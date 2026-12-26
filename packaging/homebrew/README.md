# Homebrew Tap 发布指南（零成本开源分发）

通过自建一个免费的 GitHub 仓库 `homebrew-tapux`，macOS 用户可以通过 Homebrew 安装 `TapUX.app` 与 `tapux-mcp`：

```bash
brew tap LcpMarvel/tapux
brew install --cask tapux
xattr -cr /Applications/TapUX.app
```

> 说明：Homebrew 5.0+ 已移除 `--no-quarantine` 参数；由于开源版暂未购买 Apple 开发者证书公证，首次打开前执行一次 `xattr -cr /Applications/TapUX.app` 即可正常启动。

## 首次配置（一次性，约 1 分钟）

1. 在 GitHub 上创建一个公开仓库：`https://github.com/LcpMarvel/homebrew-tapux`（仓库名必须以 `homebrew-` 开头）。
2. 把首次 GitHub Release 产物里的 `tapux.rb`（或本目录下的 `Casks/tapux.rb` 填入实际 `version` 和 `sha256`）提交到该仓库的 `Casks/tapux.rb`。
3. 以后每次打 tag（例如 `git tag v0.1.0 && git push origin v0.1.0`），GitHub Actions 会自动构建无证书 DMG、计算 SHA-256 并在 Release 附件里生成最新 `tapux.rb`，复制更新即可。
