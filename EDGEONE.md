# EdgeOne Makers 部署约定

仓库根目录对应 `itsyouke.com/`，每个独立网页放在一个一级目录中。

## 页面路径

- `E:\codex\ItsYouke\xrsz\` -> `https://itsyouke.com/xrsz/`
- `E:\codex\ItsYouke\sjzpoker\` -> `https://itsyouke.com/sjzpoker/`
- `E:\codex\ItsYouke\palbreed\` -> `https://itsyouke.com/palbreed/`
- `E:\codex\ItsYouke\site3\` -> `https://itsyouke.com/site3/`

新页面需要在 `projects.json` 和 `sitemap.xml` 中登记。页面内部优先使用相对路径，避免影响本地预览和自定义域名。

## 小店经营账本的云端配置

`xrsz` 使用 `/edge-functions/api/xrsz.js` 提供登录和数据同步接口。第一次部署前需要在 EdgeOne Makers 控制台完成以下设置：

KV 审批期间，`xrsz/app.js` 中的 `TEMPORARY_LOCAL_MODE` 保持为 `true`。页面无需登录即可使用，数据只保存在当前域名下的当前浏览器中。应定期通过“数据备份”导出 JSON；清除浏览器数据、使用无痕窗口或更换设备都不会自动带走这些记录。

1. 开通 KV Storage，并创建一个命名空间，建议命名为 `xrsz-data`。
2. 将命名空间绑定到当前 `itsyouke` 项目，变量名必须填写 `XRSZ_KV`。
3. 在项目的生产环境中新增环境变量：
   - `XRSZ_USERNAME`：登录账号。
   - `XRSZ_PASSWORD`：登录密码，建议使用 Secret 类型。
   - `XRSZ_SESSION_SECRET`：用于签署登录会话的随机长字符串，建议使用 Secret 类型且不少于 32 个字符。
4. 重新部署项目，使 KV 绑定和环境变量生效。
5. 将 `xrsz/app.js` 顶部的 `TEMPORARY_LOCAL_MODE` 改为 `false`，提交并再次部署。首次登录时，页面会询问是否将审批期间的本机数据迁移到云端；只有迁移成功后才会移除正在使用的本机数据，并额外保留一份浏览器内迁移备份。

账号信息只保存在 EdgeOne 环境变量中，不会写入 Git 仓库。云端模式下由 KV 保存产品和订单数据，浏览器保存登录 Cookie；迁移完成后还会在浏览器中保留一份迁移时的数据副本。

## 静态构建配置

- 根目录：仓库根目录
- 输出目录：`.` 或 `/`
- 编译命令：留空
- 安装命令：留空

Functions 会根据 `edge-functions` 目录自动生成 API 路由。
