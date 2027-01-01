/* _dashboard/view.js — 兼容旧版 dataviewjs 入口的轻量转发桥 */
if (input?.personal) {
  const dashboard = app.plugins.getPlugin("second-brain-dashboard");
  if (!dashboard) dv.paragraph("请在 设置 → 第三方插件 中启用「第二大脑看板」。");
  else try { await dashboard.mount(dv); } catch (e) { dv.paragraph("看板加载失败：" + e.message); }
  return;
}
dv.paragraph("请升级至新版「第二大脑」首页（原生视图或 second-brain 代码块），无需依赖 Dataview。");
