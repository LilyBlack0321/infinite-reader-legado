# v0.5.1

**下载 [infinite-reader-legado-0.5.1.zip](https://github.com/LilyBlack0321/infinite-reader-legado/releases/download/v0.5.1/infinite-reader-legado-0.5.1.zip)**，解压后即可在桌面版 Edge 或 Chrome 中加载。GitHub 自动生成的 Source code 压缩包需要自行编译。

### 本次更新

- 设置页增加“复制 ID”，可直接粘贴到本地阅读器。连接检查会报告扩展版本，通信协议仍为 v1。
- 可在 `127.0.0.1:5173` 和 `localhost:5173` 中选择一个受信任的本地书架。默认沿用前者。两个地址的书库相互独立，请选择原来使用的地址。
- 从 v0.5.0 升级时，请将解压后的文件覆盖到原扩展目录，在浏览器扩展管理页点击“重新加载”，再刷新书架。无需卸载。

### 安装

1. 将 ZIP 解压到固定目录，保留其中的全部文件。
2. 打开 `edge://extensions/` 或 `chrome://extensions/`，开启“开发人员模式”。
3. 点击“加载解压缩的扩展”，选择直接包含 `manifest.json` 的目录。
4. 点击扩展图标，按需配置手机 Web 服务或 WebDAV。WebDAV 请使用网盘的独立应用密码。
5. 在“连接本地阅读器”中选择书架地址并复制 ID，在书架的“扩展 → 联动阅读 3.0”中配对。

**兼容范围**　这是独立社区扩展。扩展设置页可单独查询 WebDAV 进度。导入和接读需要带“扩展 → 联动阅读 3.0”入口的本地版 Infinite Reader，阅读器接入改动尚未合入上游。线上站点无法调用此扩展。

### 本版功能

- 在局域网中读取阅读 3.0 手机书架、TXT 目录和章节，支持同步阅读位置。
- 通过 WebDAV 读写 `bookProgress` 进度，支持手机 Web 服务关闭后接读。
- 提供中英文设置页、临时连接、口令加密和“记住此设备”。记住设备后不再空闲锁定，仅建议在个人电脑上开启。

默认兼容写回会核对阅读位置，但无法阻止同时写入。请避免两端同时更新同一本书。升级已有扩展时请沿用原目录，重新加载即可。

### English

Download the compiled ZIP above, extract it and load the folder containing `manifest.json` in desktop Edge or Chrome with Developer mode enabled. The extension can query WebDAV progress independently. Phone TXT import and reading progress sync require a compatible local Infinite Reader build with **Extensions → Link Legado**. This integration is pending upstream. Use **Remember this device** only on a private computer.

This update adds **Copy ID**, reports the extension version alongside protocol v1, and lets you choose one trusted shelf at `127.0.0.1:5173` or `localhost:5173`. Keep using your existing address and installation folder, then reload the extension and refresh the shelf.
