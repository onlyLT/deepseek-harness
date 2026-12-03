/** Chinese administrator copy for the independently deployed maintenance page. */
export const zh = {
  title: '系统升级', subtitle: '上传离线升级包，保留配置、会话和材料。',
  loginTitle: '管理员验证', tokenLabel: '升级管理员凭据', connect: '进入升级管理',
  tokenHelp: '凭据由运维首次安装升级组件时提供，与 Meridian 小组登录地址不同。',
  current: '当前版本', logout: '退出管理', choose: '选择升级包',
  packageHelp: '请选择发布的 .mup 文件。系统会检查签名、适用版本和文件完整性。',
  upload: '上传并验证', target: '待安装版本',
  confirm: '我已通知使用者结束任务，允许暂时停机。恢复旧版本时，我接受恢复到升级前的数据。',
  apply: '一键升级', rollback: '恢复升级前版本',
  rollbackHelp: '恢复会撤回升级后新增的会话、配置和材料；恢复前的数据会另行保留供运维取回。',
  status: '升级状态', initial: '请先验证管理员身份。',
  footer: '上传完成并启动升级后，关闭浏览器或断开 VPN 不会取消服务器操作。',
  missing: '请选择 .mup 升级包。', network: '连接中断。若已开始升级，服务器会继续执行；请重新连接查看状态。',
  uploaded: '上传完成，正在验证升级包…', uploading: '正在上传：', pending: '已提交，请等待服务器更新状态。',
  rollbackConfirm: '确定恢复到升级前的程序和数据？升级后新增内容将移入恢复前数据目录，不会自动合并。',
};
