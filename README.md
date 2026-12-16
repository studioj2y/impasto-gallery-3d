# Impasto Gallery 3D

基于 Three.js + GLSL3 进阶 PBR 厚涂着色器打造的 Web 3D 虚拟美术馆，专为呈现高明度粉彩与雕塑感画刀厚涂（Impasto）画作的实体颜料质感与展厅光影氛围。

## 目录结构

```text
impasto-gallery-3d/
├── web/                     # 前端 3D 虚拟展厅 (Vite + TypeScript + Three.js)
│   ├── public/artworks/     # 画作图片与展厅布局配置 (gallery.json)
│   └── src/
│       ├── core/            # 资产加载、材质封装、程序化演示画生成
│       ├── gallery/         # 数据驱动展厅建模、画作实体、漫游/品鉴交互控制
│       ├── shaders/         # GLSL3 进阶厚涂 PBR 着色器 (POM/彩色自阴影/双叶GGX)
│       ├── workers/         # Web Worker 异步贴图提取 (防主线程卡顿 + JPEG 去块)
│       ├── styles/          # 极简玻璃态展厅 HUD 与品鉴面板样式
│       ├── types/           # 展厅配置与 Worker 通信类型定义
│       └── main.ts          # 场景入口、后处理管线与 HUD 交互绑定
├── pipeline/                # [M2 预留] 本地 Python 4K 离线高精度贴图管线
└── docs/                    # 贴图通道协议与策展配置文档
```

## 本地启动

```bash
cd web
npm install
npm run dev
```

## 部署到 Vercel

1. 将本仓库推送至 GitHub (`https://github.com/studioj2y/impasto-gallery-3d.git`)。
2. 在 Vercel 导入仓库，将 **Root Directory** 设置为 `web`。
3. Framework Preset 自动识别为 **Vite**，直接点击 Deploy 即可。

## 替换为您自己的画作（第一阶段：JPEG < 1MB）

1. 将 JPEG 画作放进 `web/public/artworks/`（例如 `work-01.jpg`）。
2. 编辑 `web/public/artworks/gallery.json`，把对应展位的 `source` 改为 `./artworks/work-01.jpg`，并填写实际画幅尺寸 `physicalSize: [宽(米), 高(米)]` 与标题信息。
3. 刷新页面，Web Worker 会在后台自动完成保色相去反光、防暗部塌陷高度图、Scharr 法线与 RGBA 通道打包。
