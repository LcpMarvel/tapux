export interface SampleFlow {
  id: string;
  name: string;
  description: string;
  dsl: string;
}

/**
 * Canonical PRD V1 flow: Subscription Upgrade (订阅升级流程)
 */
export const SUBSCRIPTION_UPGRADE_DSL = `flow "订阅升级" preset:mobile

# upgrade (entry) "升级套餐"
heading "选择订阅方案"
select#plan "套餐" [月付, 年付] default:月付
text "年付立省 20%，随时可取消" tone:muted
button#open "升级" primary -> drawer right confirm

# confirm (drawer right) "确认订阅"
back -> close
text "请确认升级到当前所选套餐并完成支付"
button#pay "确认支付" primary -> state pending

# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付，请勿重复点击..." tone:muted
result failure -> state error keep upgrade.plan
result success -> close + navigate success

# confirm:error (variantOf: confirm)
text "支付失败" tone:error
button#pay "重试" primary -> state pending

# success "升级成功"
heading "升级成功"
text "您的专业版订阅已生效" tone:success
back -> upgrade
`;

/**
 * M2 10-task benchmark suite covering mobile, desktop, modals, drawers,
 * shared layouts, conditional branches, forms, waiting/retry states, and multi-step flows.
 */
export const M2_BENCHMARK_FLOWS: SampleFlow[] = [
  {
    id: "01-subscription-upgrade",
    name: "订阅升级（PRD 基准任务）",
    description: "选择套餐、右侧抽屉确认、防重复提交等待态、失败保留套餐重试与成功返回",
    dsl: SUBSCRIPTION_UPGRADE_DSL,
  },
  {
    id: "02-api-key-create",
    name: "创建 API Key（桌面弹窗）",
    description: "控制台创建密钥弹窗、等待态、失败重试、成功后展示一次性密钥",
    dsl: `flow "创建 API Key" preset:desktop

@shared top_notice
  badge "安全操作 · 密钥仅展示一次"

# keys (entry) "API 密钥管理"
use top_notice
list#existing "已有密钥" [prod-key-01, staging-key]
button#create "新建密钥" primary -> modal create_modal

# create_modal (modal) "新建 API Key"
back -> close
input#name "密钥名称" placeholder:"例如：production-api" required
select#scope "权限范围" [只读, 读写, 管理员] default:只读
button#submit "创建" primary -> state pending

# create_modal:pending (variantOf: create_modal)
disable submit, name, scope
text "正在生成密钥..." tone:muted
result failure -> state error keep create_modal.name, create_modal.scope
result success -> close + navigate created

# create_modal:error (variantOf: create_modal)
text "密钥名称已存在或网络异常" tone:error
button#submit "重试创建" primary -> state pending

# created "密钥已创建"
heading "密钥已生成"
text "请立即复制保存，离开后将无法再次查看" tone:warning
button#done "返回列表" primary -> navigate keys
back -> keys
`,
  },
  {
    id: "03-oauth-login-branch",
    name: "登录条件分支（老用户/新用户）",
    description: "邮箱验证码登录，根据是否已注册分支跳转首页或引导页",
    dsl: `flow "登录与新手引导" preset:mobile

# login (entry) "登录"
heading "欢迎回来"
input#email "邮箱" placeholder:"you@example.com" required
button#next "继续" primary -> state verifying

# login:verifying (variantOf: login)
disable next, email
text "正在验证账号..." tone:muted
result failure -> state error keep login.email
result success -> branch "老用户": navigate home | "新用户": navigate onboarding

# login:error (variantOf: login)
text "邮箱格式无效或服务不可用" tone:error
button#next "重新验证" primary -> state verifying

# onboarding "完善资料"
input#nickname "昵称" required
button#finish "开始使用" primary -> navigate home
back -> login

# home "工作台"
heading "今日待办"
text "登录完成" tone:success
`,
  },
  {
    id: "04-delete-workspace-confirm",
    name: "高危删除二次确认",
    description: "输入项目名称解锁危险操作弹窗、等待删除、失败保留并返回",
    dsl: `flow "删除工作区" preset:desktop

# settings (entry) "工作区设置"
heading "危险区域"
text "删除后所有数据将无法恢复" tone:warning
button#delete_btn "删除工作区" danger -> modal confirm_delete

# confirm_delete (modal) "确认删除工作区"
back -> close
input#confirm_name "输入工作区名称" placeholder:"tapux-demo" required
checkbox#ack "我已了解此操作不可撤销"
button#confirm "永久删除" danger enabledWhen:confirm_name="tapux-demo" && ack=on -> state pending

# confirm_delete:pending (variantOf: confirm_delete)
disable confirm, confirm_name, ack
text "正在清理工作区资源..." tone:muted
result failure -> state error keep confirm_delete.confirm_name
result success -> close + navigate deleted

# confirm_delete:error (variantOf: confirm_delete)
text "删除失败：仍有正在运行的任务" tone:error
button#confirm "重试删除" danger -> state pending

# deleted "已删除"
heading "工作区已移除"
button#back_home "返回首页" -> navigate settings
back -> settings
`,
  },
  {
    id: "05-checkout-coupon",
    name: "电商结算与优惠券抽屉",
    description: "长屏表单、底部优惠券浮层叠加与保留表单值、提交下单",
    dsl: `flow "订单结算" preset:mobile

# checkout (entry) "确认订单"
card#address "收货地址" "上海市浦东新区张江路 88 号"
select#shipping "配送方式" [标准快递, 次日达] default:标准快递
switch#invoice "需要电子发票" off
button#coupon "选择优惠券" secondary -> overlay coupon_sheet
button#place "提交订单" primary -> state submitting

# coupon_sheet (overlay) "可用优惠券"
back -> close
radio#selected_coupon "优惠券" [满200减30, 9折券, 不使用] default:满200减30
button#apply "确定使用" primary -> close

# checkout:submitting (variantOf: checkout)
disable place, coupon
text "正在锁单并扣款..." tone:muted
result failure -> state error keep checkout.shipping, checkout.invoice
result success -> navigate paid

# checkout:error (variantOf: checkout)
text "库存不足或扣款超时" tone:error
button#place "重新提交" primary -> state submitting

# paid "支付完成"
heading "下单成功"
text "预计明日送达" tone:success
back -> checkout
`,
  },
  {
    id: "06-team-invite",
    name: "团队成员邀请与权限分配",
    description: "桌面侧边抽屉邀请成员、角色选择、发送邀请等待与失败重试",
    dsl: `flow "邀请团队成员" preset:desktop

# members (entry) "成员管理"
tabs#filter [全部成员, 待接受] default:全部成员
list#list "当前成员" [Alice (Owner), Bob (Editor)]
button#invite "邀请成员" primary -> drawer right invite_drawer

# invite_drawer (drawer right) "邀请新成员"
back -> close
input#email "成员邮箱" placeholder:"teammate@company.com" required
select#role "角色" [成员, 管理员, 只读] default:成员
button#send "发送邀请" primary -> state sending

# invite_drawer:sending (variantOf: invite_drawer)
disable send, email, role
text "正在发送邀请邮件..." tone:muted
result failure -> state error keep invite_drawer.email, invite_drawer.role
result success -> close + navigate members

# invite_drawer:error (variantOf: invite_drawer)
text "邮件发送失败，请检查邮箱域名" tone:error
button#send "重新发送" primary -> state sending
`,
  },
  {
    id: "07-feedback-ticket",
    name: "问题反馈与附件提交",
    description: "多字段表单提交、共享顶栏、等待态防连点与成功后回退",
    dsl: `flow "提交问题反馈" preset:mobile

@shared app_bar
  badge "帮助中心"

# form (entry) "意见反馈"
use app_bar
select#category "问题类型" [功能异常, 体验建议, 账单问题] default:功能异常
textarea#detail "问题描述" placeholder:"请描述你遇到的问题..."
switch#attach_logs "附带诊断日志" on
button#submit "提交反馈" primary -> state pending

# form:pending (variantOf: form)
disable submit
text "正在上传反馈..." tone:muted
result failure -> state error keep form.category, form.detail, form.attach_logs
result success -> navigate done

# form:error (variantOf: form)
text "网络不稳定，提交失败" tone:error
button#submit "重试提交" primary -> state pending

# done "已收到反馈"
use app_bar
heading "感谢您的反馈"
text "我们将在 24 小时内处理" tone:success
back -> form
`,
  },
  {
    id: "08-profile-export",
    name: "数据导出任务",
    description: "配置导出范围弹窗、异步打包等待态、失败重试与完成下载",
    dsl: `flow "导出账户数据" preset:desktop

# privacy (entry) "隐私与数据"
heading "个人数据导出"
text "支持按范围打包为 ZIP 文件" tone:muted
button#open_export "申请导出" primary -> modal export_cfg

# export_cfg (modal) "选择导出内容"
back -> close
checkbox#include_files "包含附件文件" on
select#format "导出格式" [JSON, CSV] default:JSON
button#start "开始打包" primary -> state packing

# export_cfg:packing (variantOf: export_cfg)
disable start, format
text "正在生成导出包..." tone:muted
result failure -> state error keep export_cfg.format, export_cfg.include_files
result success -> close + navigate ready

# export_cfg:error (variantOf: export_cfg)
text "导出任务超时" tone:error
button#start "重试打包" primary -> state packing

# ready "导出就绪"
heading "数据包已准备好"
button#download "下载 ZIP" primary -> navigate privacy
back -> privacy
`,
  },
  {
    id: "09-2fa-setup",
    name: "开启两步验证（2FA）",
    description: "扫码页、输入 6 位验证码、验证中等待态、错误重试与备用码页",
    dsl: `flow "开启两步验证" preset:mobile

# security (entry) "安全设置"
switch#twofa "两步验证" off
button#setup "立即开启" primary -> navigate scan_qr

# scan_qr "绑定验证器"
image#qr "验证器二维码" h:120
input#code "6 位验证码" placeholder:"000000" required
button#verify "验证并开启" primary -> state verifying
back -> security

# scan_qr:verifying (variantOf: scan_qr)
disable verify, code
text "正在校验动态口令..." tone:muted
result failure -> state error keep scan_qr.code
result success -> navigate recovery

# scan_qr:error (variantOf: scan_qr)
text "验证码错误或已过期" tone:error
button#verify "重新验证" primary -> state verifying

# recovery "保存备用恢复码"
heading "已开启两步验证"
list#codes "备用恢复码" [ABCD-1234, EFGH-5678]
button#finish "完成" primary -> navigate security
back -> security
`,
  },
  {
    id: "10-billing-card-update",
    name: "更换付款信用卡",
    description: "账单页打开侧边抽屉更换卡号、预授权校验、失败保留卡信息重试",
    dsl: `flow "更换支付方式" preset:desktop

# billing (entry) "账单与支付"
card#current_card "当前付款方式" "Visa •••• 4242 · 到期 08/28"
button#change "更换银行卡" primary -> drawer right card_drawer

# card_drawer (drawer right) "绑定新银行卡"
back -> close
input#card_num "卡号" placeholder:"4242 •••• •••• ••••" required
input#expiry "有效期" placeholder:"MM/YY" required
switch#set_default "设为默认扣款卡" on
button#save "验证并保存" primary -> state pending

# card_drawer:pending (variantOf: card_drawer)
disable save, card_num, expiry
text "正在进行 0 元预授权校验..." tone:muted
result failure -> state error keep card_drawer.card_num, card_drawer.expiry
result success -> close + navigate billing_updated

# card_drawer:error (variantOf: card_drawer)
text "发卡行拒绝了本次预授权" tone:error
button#save "重试校验" primary -> state pending

# billing_updated "更换成功"
heading "已更新默认支付方式"
text "下个计费周期将使用新卡片扣款" tone:success
back -> billing
`,
  },
  {
    id: "11-saas-admin-console",
    name: "桌面 B 端控制台（Split + Table + Chart + Footer）",
    description: "桌面左右分栏、指标卡行、筛选 Chips、趋势折线图、可点订单表、面包屑与吸底抽屉、进度条与上传区",
    dsl: `flow "SaaS 订单与订阅后台" preset:desktop

# dashboard (entry) "订单管理后台"
split
  left
    avatar#admin "陈林" "超级管理员" badge:"Admin"
    item#nav_orders "订单列表" -> navigate dashboard
    item#nav_plans "套餐配置" -> navigate plans
  right
    row
      stat#kpi_mrr "本月 MRR" "¥48,920" tone:success
      stat#kpi_active "付费团队" "312"
      stat#kpi_churn "退款待审" "3" tone:warning
    chart#trend "近 7 天订单营收趋势" line h:120
    chips#status_filter [全部, 已支付, 退款中, 待处理] default:全部
    searchbar#q "搜索订单号或团队名..." -> branch "有匹配": state default | "无匹配": state empty
    table#orders "最近订单" [订单号, 团队, 套餐, 金额, 状态] rows:["#1042 | 星火工坊 | 年付 Pro | ¥299 | 已支付", "#1041 | 零一实验室 | 月付 Pro | ¥29 | 已支付", "#1040 | 木兰教育 | 年付 Team | ¥899 | 退款中"] -> drawer right order_drawer

# dashboard:empty (variantOf: dashboard)
hide orders
empty#no_match "未找到匹配订单" "尝试更换订单号或清空筛选词"
button#clear_q "清空筛选" secondary -> reset q + state default

# order_drawer (drawer right) "订单详情 {{订单号 | #1042}}"
back -> close
breadcrumb [订单管理, 订单 {{订单号 | #1042}}]
stepper#st [下单, 已支付, 售后] default:已支付
card#summary "{{团队 | 星火工坊}} · {{套餐 | 年付 Pro}}" "实付 {{金额 | ¥299}} · 当前状态：{{状态 | 已支付}}"
radio#action_type "处理动作" [仅开具发票, 发起退款] default:仅开具发票
input#refund_reason "退款原因" placeholder:"填写内部审核备注" visibleWhen:action_type="发起退款"
footer
  row
    button#cancel "关闭" secondary -> close
    button#submit "提交处理" primary -> state pending

# order_drawer:pending (variantOf: order_drawer)
disable submit, cancel
text "正在同步至支付网关..." tone:muted
result failure -> state error keep order_drawer.action_type, order_drawer.refund_reason
result success -> close + navigate dashboard + toast "订单处理已完成"

# order_drawer:error (variantOf: order_drawer)
text "支付网关超时，请重试" tone:error
button#submit "重试提交" primary -> state pending

# plans "套餐配置"
split
  left
    avatar#admin "陈林" "超级管理员" badge:"Admin"
    item#nav_orders "订单列表" -> navigate dashboard
    item#nav_plans "套餐配置" -> navigate plans
  right
    breadcrumb [系统设置, 套餐配置]
    heading "订阅方案与席位"
    progress#seats "团队席位用量 · 18 / 20" 90% tone:warning
    grid cols:2
      card#p1 "月付 Pro · ¥29/月" "无限私有流程与 MCP 同步"
      card#p2 "年付 Pro · ¥299/年" "立省 20% + 离线原型导出"
    upload#invoice_tpl "上传自定义发票抬头模板" "支持 PDF / PNG，最大 10MB"
    button#save_plan "发布配置" primary -> toast "套餐配置已生效"
`,
  },
];
