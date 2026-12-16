# 贴图通道与数据契约规范 (v2)

前端着色器统一采用 **3 贴图打包协议**，无论来自浏览器 Web Worker 实时估算，还是后期本地 Python 4K 离线管线，均使用完全一致的格式：

| 贴图 Uniform | 色彩空间 | 通道定义 | 推荐格式 (离线4K) |
| :--- | :--- | :--- | :--- |
| `uAlbedoMap` | sRGB | RGB = 去反光反照率 (De-lighted Albedo) | WebP / KTX2 |
| `uNormalMap` | Linear (NoColorSpace) | RGB = OpenGL 切线空间法线 (+X 右, +Y 上, +Z 外)，Mipmap 用于清漆平滑法线 | PNG / KTX2 (UASTC) |
| `uDataMap` | Linear (NoColorSpace) | **R**: Height (POM/自阴影)<br>**G**: Roughness (基础粗糙度)<br>**B**: Cavity AO / Thickness<br>**A**: Clearcoat Mask (清漆光泽分布) | PNG / KTX2 (UASTC) |

## `gallery.json` 展品配置说明

- **模式 A（阶段一：单张 JPEG 实时估算）**：
  ```json
  {
    "mode": "jpeg",
    "source": "./artworks/01.jpg"
  }
  ```
- **模式 B（阶段二：离线高精度 3 贴图直读）**：
  ```json
  {
    "mode": "offline",
    "maps": {
      "albedo": "./artworks/01/albedo.webp",
      "normal": "./artworks/01/normal.png",
      "data": "./artworks/01/data.png"
    }
  }
  ```
