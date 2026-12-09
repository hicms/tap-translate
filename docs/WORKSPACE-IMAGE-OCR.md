# Workspace: images, image collections, PDF and OCR

This note covers what the workspace does with images and PDFs, what is downloaded, and what leaves your device. The workspace has no account and no backend.

## What it does

- **Image translation** (`#/image`): recognize the text blocks in a picture, translate them, and export a PNG with the translation drawn over the original.
- **Image collections** (`#/graphic`): add many images (natural file-name order), translate page by page (a failed page is marked and the run continues), and export a ZIP (the exported PNGs may total up to 512 MiB, because the archive is built in memory).
- **PDF**: a PDF with a text layer is read directly as a document. A scanned PDF (no text layer) is rendered page by page and read with OCR (up to 300 pages, cancellable, progress per page). Multi-column layout analysis is not done: blocks follow reading order by position.

## Text recognition (OCR)

- Models: PP-OCRv6 small (detection + recognition), Apache-2.0, about 31 MB (29.6 MiB) in total. They are **not** bundled. The first time you use OCR, the page asks for confirmation and downloads them from `huggingface.co` at a pinned repository revision. Each file is checked against a fixed SHA-256 before use; a mismatch is rejected.
- The files are stored in the browser Cache API and are reused afterwards. You can delete them from the page.
- Inference runs locally with the bundled ONNX Runtime WebAssembly build (about 15 MB of the extension package). The manifest CSP is `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`: `wasm-unsafe-eval` is only needed to compile that local WebAssembly. No remote scripts and no `unsafe-eval`.
- Downloading the models needs no extra host permission (the extension page fetches `huggingface.co` and its CDN, which allow cross-origin requests). The download is data, not code, and carries none of your content.
- Supported scripts: Simplified and Traditional Chinese, Cantonese, English, Japanese and Latin-alphabet languages. Cyrillic, Korean, Arabic and Indic scripts are not supported by the bundled dictionary, and the page says so instead of guessing.

## Privacy and data

- Images and PDF pages are never uploaded. Only the recognized or extracted text blocks are sent to the translation provider you configured.
- Image blobs, image collections and their projects stay in IndexedDB on this device. They are **not** part of the unified export/import and **not** part of GitHub sync. History records for image and collection work do travel with a backup; if the project is missing after a restore, the page says so and returns to the list.
- Restoring a backup replaces history, favorites, styles, glossaries and documents. It does not touch existing image collections.
- Firefox `data_collection_permissions` is unchanged: the OCR model download is not collection of your data.

## Known limits

- Firefox support for the workspace, PDF and OCR pipeline has not been tested in a real browser yet.
- A very long translation can outlive a background service-worker lifetime; the page reports the failure and the job can be retried.

---

# 工作区：图片、图文集、PDF 与文字识别

工作区没有账号和后端。本文说明图片、PDF 的处理方式、需要下载什么、哪些内容会离开本机。

## 功能

- **图片翻译**（`#/image`）：识别图片中的文字块，翻译后导出译文叠加在原图上的 PNG。
- **图文集**（`#/graphic`）：批量添加图片（按文件名自然排序），逐页翻译（某页失败会标记并继续），可导出 ZIP（压缩包在内存中生成，导出的 PNG 合计上限 512 MiB）。
- **PDF**：带文字层的 PDF 直接按文档读取；扫描版 PDF（无文字层）逐页渲染后用 OCR 读取，最多 300 页，可取消，按页显示进度。不做多栏版面分析，文字块按位置的阅读顺序排列。

## 文字识别（OCR）

- 模型：PP-OCRv6 small（检测 + 识别），Apache-2.0，合计约 31 MB（29.6 MiB）。模型**不随扩展打包**：首次使用 OCR 时页面会请求确认，并从 `huggingface.co` 的固定版本下载；每个文件用固定 SHA-256 校验，不一致即拒绝。
- 文件保存在浏览器 Cache API 中，之后复用，可在页面内删除。
- 推理在本机用随包的 ONNX Runtime WebAssembly 完成（约占扩展包 15 MB）。扩展页 CSP 为 `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`：`wasm-unsafe-eval` 只用于编译本地 wasm，没有远程脚本，也没有 `unsafe-eval`。
- 下载模型不需要新增主机权限（扩展页直接请求 `huggingface.co` 及其 CDN，均允许跨源）。下载的是数据而非代码，也不携带你的内容。
- 支持的文字：简体/繁体中文、粤语、英文、日文及拉丁字母语言。西里尔、韩文、阿拉伯和印度系文字不在随包字典内，页面会明确提示而不是乱识别。

## 隐私与数据

- 图片和 PDF 页面不会上传，只有识别或提取出的文字块会发送到你配置的翻译服务。
- 图片数据、图文集及其项目只保存在本机 IndexedDB，**不进入**统一导出/导入，也不参与 GitHub 同步。图片与图文集的历史记录会随备份导出；恢复后若项目不存在，页面会提示并返回列表。
- 恢复备份会替换历史、收藏、风格、术语库和文档，不会改动已有的图文集。
- Firefox 的 `data_collection_permissions` 不变：下载 OCR 模型不属于收集你的数据。

## 已知限制

- 尚未在真实 Firefox 中测试工作区、PDF 与 OCR 流程。
- 很长的翻译可能超过后台 service worker 的存活时间，页面会报错，可重试。
