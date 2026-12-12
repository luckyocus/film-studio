# 映室 · 胶片调色台

用新版 Chrome、Edge、Firefox 或 Safari 打开同目录的 `index.html`。默认载入「日落街景」。画布上方的三个按钮可随时切换样片，导入自己的照片后也可使用。亮色按钮表示当前样片，琥珀色下划线表示正在加载。

## Unsplash 样片

- [人像肤色 · Jurica Koletić](https://unsplash.com/photos/man-wearing-henley-top-portrait-7YVZYZeITc8)
- [日落街景 · Stefan Szankowski](https://unsplash.com/photos/people-crossing-busy-street-in-tokyo-KfuvTrPxU08)
- [暗调夜景 · Valentin BEAUVAIS](https://unsplash.com/photos/wet-street-at-night-in-tokyo-yVUQlyRlJSw)

仅在打开页面或选择样片时向 `images.unsplash.com` 请求对应的 JPG，宽高均限制在 1800 像素以内，导出尺寸以实际收到的图片为准。请求使用 CORS，不带凭据或来源页地址。个人照片仅在本机解码、调色和导出，不会上传。导入照片会取消正在加载的样片。

网络失败、超过约 3 秒、跨域读取受限或解码失败时，页面会显示本机生成的 1800 × 1200 Canvas 测试图。图中包含 24 个色块、冷暖光照、连续渐变、暗部阶梯和固定颗粒，仅供观察调色效果，非实拍，也不能用于色彩校准。点击样片按钮可重试。

## 使用

1. 点击「导入照片」，或将一张照片拖到页面上。支持 JPG、PNG，以及浏览器能够解码的 WebP 等常见位图。上一次成功载入的影像会在导入失败时保留。
2. 从三列缩略图中选择「暖调日常 W01」「冷调街景 C02」或「银盐黑白 S03」。白框标出当前风格。拖动滑块调整强度，0% 保留原始色彩，双击滑块恢复默认的 80%。按住「对比原图」查看原图，松开即返回调色预览。
3. 选择 JPG 或 PNG，点击「导出照片」。导出使用点击时选定的风格和强度，原图对比只影响预览。PNG 保留透明度，JPG 将透明区域合成到白底并进行有损编码。

键盘可用 Tab 在控件间移动，方向键切换风格或调整强度，聚焦「对比原图」后按住空格键或回车键查看原图。失焦、切换标签页或导入照片时会结束对比。窄屏下，调色面板位于预览下方，空间不足时可在面板内滚动。

## 像素与尺寸

导入时按文件内的方向信息解码。交互预览的长边最多为 1500 像素，每次调整都从同一份未调色像素开始。导出在独立画布上按方向校正后的完整宽高绘制，逐条带处理 RGB，保留 alpha。导出会重新编码图像，原文件的 EXIF 元数据不会复制到输出文件。

可处理的最大尺寸取决于浏览器画布限制和设备内存。无法分配、读取或编码完整画布时，页面会提示失败。快速连续导入时，以最后一次选择为准，替换照片会取消尚未生成的导出。

## 应用图标与打包

`assets/icon.svg` 是 1024 × 1024 可编辑母版，也是网页图标。`assets/icon.png` 用于桌面窗口。修改母版后，请同步更新 PNG、Windows 的项目根目录图标 `icon.ico`（即 `Camera/icon.ico`） 和 macOS 的 `assets/icon.icns`。

在本目录运行 `npm run dist:win` 重建 Windows 便携版和安装包，或在 macOS 上运行 `npm run dist:mac` 重建 DMG。

Windows 打包只使用根目录的 `icon.ico`。`package.json` 的 `build.files` 白名单显式包含该文件，`build.win.icon` 指向它，`build.win.signAndEditExecutable` 设为 `true` 以写入应用程序图标。electron-builder 26.18.0 的便携版通过 NSIS 继承 Windows 图标，不支持单独设置 `portable.icon`。

在同一路径覆盖 EXE 后，Windows 资源管理器可能仍显示缓存的旧图标。可在 Camera 目录运行以下命令，将便携版构建到新目录，再查看其中的 EXE 图标。

```powershell
npm.cmd run dist:portable -- --config.directories.output=dist/icon-check
```

## 本地检查

在本目录运行以下命令。测试使用 Node.js 内置模块，运行页面本身无需 Node.js。

```powershell
node --test
node smoke.cjs
```

算法测试覆盖三个风格的零强度、线性混合、色彩方向、黑白通道和透明度。冒烟测试需要 Node.js 22+ 及本机 Chromium 浏览器，默认使用 Windows 标准位置的 Chrome，也可用环境变量 `CHROME_BIN` 指定可执行文件路径。它通过本机环回调试端口打开 file:// 页面，使用 CDP Fetch 拦截样片请求，模拟允许跨域的位图、HTTP 错误和缺少跨域许可的响应。测试检查样片切换、测试图、照片导入、无效文件恢复、强度重置、指针和键盘按住对比、两种导出，以及桌面和手机尺寸下的布局与滚动范围。测试读取内存中的导出文件，不向下载目录写入图片。
