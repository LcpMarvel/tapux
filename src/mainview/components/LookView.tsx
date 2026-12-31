import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Monitor,
  Palette,
  Smartphone,
  Sparkles,
  Maximize2,
} from "lucide-react";
import {
  buildLookPromptTemplate,
  extractDesignScreenRefs,
  interpolateTemplate,
  recommendHeroScreens,
  type LookViewport,
  type ResolvedGraph,
} from "../../../packages/core/src/index.ts";

interface LookViewProps {
  filePath: string;
  designHtmlPath: string;
  designHtml?: string;
  flowUpdatedAt: number;
  designUpdatedAt?: number;
  graph: ResolvedGraph;
  viewport: LookViewport;
  onViewportChange: (viewport: LookViewport) => void;
  scrollToScreenRequest: { screenId: string; seq: number } | null;
  onShortcut?: (key: "1" | "2" | "3" | "k") => void;
  onCopyText: (text: string) => Promise<boolean>;
  onDownloadDesignHtml: () => void;
}

const savedLookScrollByFile = new Map<string, number>();

function injectLookScrollRuntime(rawHtml: string, initialScrollY: number): string {
  const safeY = Number.isFinite(initialScrollY) && initialScrollY > 0 ? Math.round(initialScrollY) : 0;
  const runtimeScript = `<script data-tapux-look-runtime>
(function(){
  var y = ${safeY};
  if (y > 0) {
    window.addEventListener("DOMContentLoaded", function(){ window.scrollTo(0, y); });
    window.addEventListener("load", function(){ window.scrollTo(0, y); });
  }
  var ticking = false;
  window.addEventListener("scroll", function(){
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function(){
      ticking = false;
      try { parent.postMessage({ __tapuxLookScroll: Math.round(window.scrollY || 0) }, "*"); } catch(e){}
    });
  }, { passive: true });
  window.addEventListener("keydown", function(ev){
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey) {
      var k = String(ev.key || "").toLowerCase();
      if (k === "1" || k === "2" || k === "3" || k === "k") {
        ev.preventDefault();
        try { parent.postMessage({ __tapuxLookShortcut: k }, "*"); } catch(e){}
      }
    }
  });
  window.addEventListener("message", function(ev){
    var sid = ev && ev.data && ev.data.__tapuxScrollToScreen;
    if (typeof sid !== "string" || !sid) return;
    var nodes = document.querySelectorAll("[data-tapux-screen]");
    for (var i = 0; i < nodes.length; i++) {
      var attr = nodes[i].getAttribute("data-tapux-screen") || "";
      if (attr === sid || attr.split(":")[0] === sid.split(":")[0]) {
        nodes[i].scrollIntoView({ behavior: "smooth", block: "center" });
        break;
      }
    }
  });
})();
</script>`;

  const lower = rawHtml.toLowerCase();
  const lastBodyClose = lower.lastIndexOf("</body>");
  if (lastBodyClose !== -1) {
    return `${rawHtml.slice(0, lastBodyClose)}${runtimeScript}${rawHtml.slice(lastBodyClose)}`;
  }
  return `${rawHtml}\n${runtimeScript}`;
}

export const LookView: React.FC<LookViewProps> = ({
  filePath,
  designHtmlPath,
  designHtml,
  flowUpdatedAt,
  designUpdatedAt,
  graph,
  viewport,
  onViewportChange,
  scrollToScreenRequest,
  onShortcut,
  onCopyText,
  onDownloadDesignHtml,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pendingScreenRef = useRef<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const designFileName = useMemo(() => {
    const parts = designHtmlPath.split(/[\\/]/);
    return parts[parts.length - 1] || "flow.design.html";
  }, [designHtmlPath]);

  const referencedScreens = useMemo(
    () => (designHtml ? extractDesignScreenRefs(designHtml) : []),
    [designHtml],
  );

  const recommendedHeroes = useMemo(() => recommendHeroScreens(graph), [graph]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Listen strictly for scroll & shortcut messages originating from our sandboxed Look iframe
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const y = e.data?.__tapuxLookScroll;
      if (typeof y === "number" && Number.isFinite(y) && y >= 0) {
        if (savedLookScrollByFile.size > 40 && !savedLookScrollByFile.has(filePath)) {
          const oldest = savedLookScrollByFile.keys().next().value;
          if (oldest) savedLookScrollByFile.delete(oldest);
        }
        savedLookScrollByFile.set(filePath, y);
      }
      const sc = e.data?.__tapuxLookShortcut;
      if ((sc === "1" || sc === "2" || sc === "3" || sc === "k") && onShortcut) {
        onShortcut(sc);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [filePath, onShortcut]);

  // Forward sidebar screen jump requests into the sandboxed iframe (and buffer until iframe onLoad)
  useEffect(() => {
    if (!scrollToScreenRequest) return;
    pendingScreenRef.current = scrollToScreenRequest.screenId;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { __tapuxScrollToScreen: scrollToScreenRequest.screenId },
        "*",
      );
    } catch {}
  }, [scrollToScreenRequest]);

  const handleIframeLoad = () => {
    const pending = pendingScreenRef.current;
    if (!pending) return;
    pendingScreenRef.current = null;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { __tapuxScrollToScreen: pending },
        "*",
      );
    } catch {}
  };

  const augmentedSrcDoc = useMemo(() => {
    if (!designHtml) return "";
    const savedY = savedLookScrollByFile.get(filePath) ?? 0;
    return injectLookScrollRuntime(designHtml, savedY);
  }, [designHtml, filePath]);

  const flowNewerThanDesign =
    Boolean(designHtml) &&
    typeof designUpdatedAt === "number" &&
    flowUpdatedAt - designUpdatedAt > 2500;

  const handleCopyPrompt = async (key: string, promptText: string) => {
    const ok = await onCopyText(promptText);
    if (ok) {
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const scrollToScreenInFrame = (screenId: string) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { __tapuxScrollToScreen: screenId },
        "*",
      );
    } catch {}
  };

  if (!designHtml) {
    const createPrompt = buildLookPromptTemplate(filePath, graph);
    return (
      <div className="look-shell">
        <div className="look-empty-wrap">
          <div className="look-empty-card">
            <div className="look-empty-icon">
              <Palette size={20} color="#2563eb" />
            </div>
            <div className="look-empty-title">尚未生成高保真视觉定调单页</div>
            <div className="look-empty-desc">
              交互流程跑通后、正式写业务代码前，让 Coding Agent 生成一张伴生单页{" "}
              <span className="mono">{designFileName}</span>：上半部 1:1 渲染代表性核心屏，下半部沉淀{" "}
              <span className="mono">:root</span> 配色字体变量与控件状态条，彻底告别视觉盲盒。
            </div>

            {recommendedHeroes.length > 0 && (
              <div className="look-recommend-box">
                <div className="look-recommend-label">自动推荐定调核心屏（无需重复画全量分支）</div>
                <div className="look-chip-row">
                  {recommendedHeroes.map((s) => (
                    <span key={s.id} className="look-screen-pill">
                      <span className="mono">#{s.id}</span>
                      <span>{interpolateTemplate(s.title)}</span>
                      <span className="look-kind-tag">{s.kind}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="look-empty-actions">
              <button
                type="button"
                className="wf-btn primary"
                style={{ width: "auto", padding: "0 18px", gap: 7 }}
                onClick={() => handleCopyPrompt("create", createPrompt)}
              >
                {copiedKey === "create" ? <Check size={14} /> : <Sparkles size={14} />}
                <span>
                  {copiedKey === "create"
                    ? "已复制定调指令，粘贴给 Agent 即可生成"
                    : "复制视觉定调指令给 Coding Agent"}
                </span>
              </button>
            </div>

            <div className="look-empty-hint">
              Agent 写入 <span className="mono">{designHtmlPath}</span> 后，当前视图将自动原地热更新展示。
            </div>
          </div>
        </div>
      </div>
    );
  }

  const syncPrompt = `当前交互流程 ${filePath} 有更新，请按最新关键屏结构同步刷新高保真视觉定调单页 ${designHtmlPath}（保留已确认的配色、字体与组件风格）。`;

  const stageWidth =
    viewport === "mobile" ? "390px" : viewport === "desktop" ? "1280px" : "100%";

  return (
    <div className="look-shell">
      <div className="look-toolbar">
        <div className="look-toolbar-left">
          <span className="look-file-badge" title={designHtmlPath}>
            <Palette size={13} color="#2563eb" />
            <span className="mono">{designFileName}</span>
          </span>

          {referencedScreens.length > 0 && (
            <div className="look-ref-pills">
              {referencedScreens.map((sid) => (
                <button
                  key={sid}
                  type="button"
                  className="look-ref-btn mono"
                  onClick={() => scrollToScreenInFrame(sid)}
                  title={`滚动到视觉稿中的 #${sid}`}
                >
                  #{sid}
                </button>
              ))}
            </div>
          )}

          {flowNewerThanDesign ? (
            <button
              type="button"
              className="look-drift-pill"
              onClick={() => handleCopyPrompt("sync", syncPrompt)}
              title="点击复制同步视觉稿的提示词"
            >
              <span>
                {copiedKey === "sync"
                  ? "✓ 已复制同步指令"
                  : "流程有新改动 · 点此复制同步提示"}
              </span>
            </button>
          ) : (
            <span className="look-live-hint">
              热更新已连接 · 直接在对话描述视觉修改即可
            </span>
          )}
        </div>

        <div className="look-toolbar-right">
          <div className="segmented compact" role="group" aria-label="视觉定调预览视口">
            <button
              type="button"
              className={`segmented-btn ${viewport === "responsive" ? "active" : ""}`}
              onClick={() => onViewportChange("responsive")}
              title="全宽画板视图"
            >
              <Maximize2 size={12.5} />
              <span>画板</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewport === "desktop" ? "active" : ""}`}
              onClick={() => onViewportChange("desktop")}
              title="1280px 桌面视口"
            >
              <Monitor size={12.5} />
              <span>1280</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewport === "mobile" ? "active" : ""}`}
              onClick={() => onViewportChange("mobile")}
              title="390px 手机视口"
            >
              <Smartphone size={12.5} />
              <span>390</span>
            </button>
          </div>

          <button
            type="button"
            className="icon-btn bordered"
            onClick={() => handleCopyPrompt("path", designHtmlPath)}
            title="复制 .design.html 路径"
          >
            {copiedKey === "path" ? <Check size={13} color="#15803d" /> : <Copy size={13} />}
            <span>{copiedKey === "path" ? "已复制" : "路径"}</span>
          </button>

          <button
            type="button"
            className="icon-btn bordered"
            onClick={onDownloadDesignHtml}
            title="下载独立单页视觉定调 HTML"
          >
            <Download size={13} />
            <span>下载 HTML</span>
          </button>
        </div>
      </div>

      <div className={`look-stage-outer ${viewport !== "responsive" ? "framed" : ""}`}>
        <div
          className={`look-iframe-frame ${viewport !== "responsive" ? "device-card" : ""}`}
          style={{ width: stageWidth, maxWidth: "100%" }}
        >
          <iframe
            ref={iframeRef}
            className="look-iframe"
            sandbox="allow-scripts"
            srcDoc={augmentedSrcDoc}
            onLoad={handleIframeLoad}
            title="TapUX Look 高保真视觉定调单页"
          />
        </div>
      </div>
    </div>
  );
};
