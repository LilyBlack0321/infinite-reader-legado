# Infinite Reader · 阅读 3.0 联动

本地桌面版 Chrome / Edge 的 Manifest V3 扩展。用户在扩展内管理手机与 WebDAV 的授权，阅读器只交换书目、TXT 章节和阅读进度。设置页跟随浏览器显示中文或英文。

**适用范围**　这是 [Infinite Reader](https://github.com/dracohu2025-cloud/infinite-reader) 的独立社区扩展。完整接读需要带有“扩展 → 联动阅读 3.0”入口的本地版阅读器。本仓库仅提供扩展源码。安装扩展不会为现有网页添加入口，线上站点也无法调用扩展。可以先在扩展设置中独立查询 WebDAV 进度。

## 安装和试用

**[下载最新版扩展](https://github.com/LilyBlack0321/infinite-reader-legado/releases/latest)**，选择附件中的 `infinite-reader-legado-版本号.zip`，解压后直接从第 2 步开始。GitHub 自动生成的 Source code 压缩包需要第 1 步编译。

1. 从源码安装时，在仓库根目录使用 Node.js 24 执行 `npm ci`，再执行 `npm test`。测试会先构建 `extension/lib/`。可用 `npm run package` 在 `dist/` 生成 ZIP 和 SHA-256 校验文件。
2. 打开 Edge 或 Chrome 的扩展管理页，开启开发人员模式，选择“加载解压缩的扩展”，选中直接包含 `manifest.json` 的目录。源码构建时为 `extension/`。更新时沿用同一路径，重新加载即可。换路径安装通常会分配新 ID，旧版密文不会自动迁移。
3. 单击扩展图标。在可信局域网中填写手机 Web 服务地址，或配置 HTTPS WebDAV 服务器和子文件夹。扩展会追加 `bookProgress/`。不需要同步手机书架时可以仅启用 WebDAV。
4. 手机验证默认先发一次无凭据的书架请求，识别不了时请手动选择。WebDAV 使用独立应用密码。
5. 选择保存方式，点击授权并确认所申请的主机。个人电脑可选“记住此设备”。如果已经连接或用口令解锁，点击“记住当前连接”即可切换，无需重填账号和应用密码。
6. 在“连接本地阅读器”中选中你平时使用的书架地址，点击“复制 ID”。回到书架，在“扩展 → 联动阅读 3.0”中粘贴并检查连接。首次配对后可沿用该 ID。

扩展只允许选中的本地书架访问。默认地址为 `http://127.0.0.1:5173/shelf`。使用 `http://localhost:5173/shelf` 的读者请在扩展内选择对应地址。两个地址分别保存书籍和进度，切换授权不会搬迁数据。切换后需要重新读取手机书架。

## 保存方式

| 方式 | 重启浏览器后 | 空闲锁定 |
| --- | --- | --- |
| 仅本次会话（默认） | 重新填写 | 5、15、30 或 60 分钟 |
| 用本地口令加密保存 | 输入独立的本地口令 | 5、15、30 或 60 分钟 |
| 记住此设备 | 在同一浏览器配置中首次使用时自动恢复 | 仅手动锁定 |

有空闲锁定时，默认时长为 15 分钟。有效联动请求会续期，查询连接状态不会续期。

“记住此设备”会替换原有口令保护，保存所有选中的服务。仅在可信的个人电脑上使用。任何能使用同一浏览器配置的人都可以同步。恢复连接本身不会访问网盘或手机，也不会自动开启某本书的自动同步。

- “立即锁定”会暂停自动连接，重启后仍暂停。点击“恢复连接”即可继续，无需口令。撤销主机权限后需重新授权。
- “取消记住并删除本机配置”会移除本机密文、设备密钥和会话，不影响书籍、手机或网盘数据。需要撤销浏览器主机授权时，另点“断开并撤销权限”。
- 连接设置不会跨浏览器同步。卸载、清除扩展存储或切换浏览器配置后，可能需要重新配置。

## 默认读写与兼容模式

新连接默认允许本地书架读取手机 TXT 和读写进度。配置 WebDAV 后，“WebDAV 兼容写回”也默认开启。可随时取消写回以切换到只读，或关闭读取以同时停止读写。“记住此设备”在恢复连接时保留这些选择。使用口令解锁时恢复默认设置。阅读器里的联动总开关和每本书的自动同步仍由用户单独开启。

- 兼容模式对所有书生效。扩展在写回前重读并核对书名、作者、章节和章内位置，写入后再读回确认。只有网盘文件修改时间或进度时间戳变化时，不会中断写回。
- 手动或自动写回使用普通 PUT，不要求文件已存在或必须不存在。如果网盘没有进度文件，可以直接新建。关闭兼容模式后，更新已有进度需使用强 ETag。
- 书籍位置变化时，请点击“核对进度”，对照文字决定保留哪一端。请避免不同设备同时写入，另一设备在复查与提交之间的更新仍可能被覆盖，刚删除的文件也可能被重新创建。

## 权限与数据边界

- 必选权限只有 `storage` 和 `alarms`。主机权限按所选服务器申请。浏览器按主机而非端口授予，代码只构造已配置地址上的固定接口。重新配置前可用“断开并撤销权限”移除旧主机权限。
- 只接受指定回环地址、端口、顶层书架与 TXT 阅读路径的外部消息。仅提供 `getStatus`、`listPhoneBooks`、`getChapters`、`getChapter`、`readProgress`、`writeProgress`。没有通用网络转发、目录遍历、删除、测试写入或远程代码。
- 信任边界为本机指定来源。仅在可信的本地阅读器占用此端口时启用或解锁扩展。该来源的脚本在授权期间可读取书架、书籍和按书名与作者标识的进度，写入授权适用于本次连接。请勿在共享或不可信机器使用。HTTP 局域网传输不加密。
- 下载的 TXT 及进度留在阅读器的本地 IndexedDB，扩展锁定不会删除它们。加密配置使用 Web Crypto 和 AES-GCM。口令模式使用 PBKDF2 派生密钥，设备模式将不可导出的 CryptoKey 存入扩展自己的 IndexedDB。密文保存在扩展本地存储中，解锁的连接暂存于扩展会话。密钥与密文都在同一浏览器配置中，无法防护已被控制的浏览器或电脑。扩展没有远端恢复服务。
- 网盘读写仅限所选目录的 `bookProgress/<书名>_<作者>.json`。手机写回使用 `/saveBookProgress`。
- 写操作开始后不会自动改投另一端。断线或回读失败时，先重新核对位置。测试使用模拟服务，不会访问真实书架和网盘。

## English

This community extension requires a local build of [Infinite Reader](https://github.com/dracohu2025-cloud/infinite-reader) with **Extensions → Link Legado** for full integration. This repository contains the extension only. The hosted reader cannot call it. You can query WebDAV progress directly in the extension settings.

Download the compiled ZIP from [Releases](https://github.com/LilyBlack0321/infinite-reader-legado/releases/latest) or use Node.js 24, `npm ci` and `npm test` to build from source. Load the folder containing `manifest.json` in desktop Chrome or Edge. Configure the phone service or HTTPS WebDAV in the extension. Use an app password. Session-only storage is the default. You can also encrypt settings with a separate local passphrase.

On a private computer, choose **Remember this device** or click **Remember current connection** after connecting or unlocking. This replaces passphrase protection. A non-exportable AES-GCM key in the extension's IndexedDB opens the encrypted settings on first use after restart. Anyone with access to this browser profile can sync. Idle locking is disabled for this mode. **Lock now** pauses automatic access until you click **Resume connection**, even across restarts. **Forget and delete local settings** removes the local connection and key without changing remote data.

Select your trusted shelf address in the extension, either `http://127.0.0.1:5173` (default) or `http://localhost:5173`. Only one can connect at a time. Each has its own local library. Switching access does not move books. Click **Copy ID**, enable **Extensions → Link Legado** on that shelf, paste the ID and check the connection. Shelf reads, progress writes and WebDAV compatibility writes are enabled by default for new connections. Turn off writes for read-only access. Remembered devices retain these preferences on reconnect. Locking ends the session. Imported books remain in browser storage. LAN HTTP is unencrypted.

Compatibility mode compares reading positions before and after a plain PUT without checking file modification dates, existence or version. A timestamp change alone does not block WebDAV progress. Simultaneous edits may still be overwritten and a deleted file can be recreated. Avoid concurrent writes. If compatibility mode is disabled, updates to existing files require a strong ETag.
