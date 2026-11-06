# PCB Delivery Export

[简体中文](./README.md) | [English](./README.en.md)

适用于 EasyEDA Pro 的 PCB 交付文件一键导出扩展。

制造要求新增板层数、外层铜厚和多层板内层铜厚：打开配置窗口后从当前 PCB 板层设置读取，可人工修改，铜厚统一使用 oz。各层铜厚不同时按从上到下的顺序用英文逗号分隔。未能读取的字段留空并提示人工填写，不沿用其他板子的值；最终值写入制造要求文件、Gerber ZIP 和导出报告。

## 功能

Gerber、BOM 和坐标文件（CPL / Pick & Place）为默认必选项。还可以自由组合导出：

- 原理图 PDF
- STEP 3D 模型
- 交互式 BOM（HTML）
- EasyEDA 工程源文件 V3（`.epro2`）或 V2（`.epro`）
- 导出前 DRC 检查

插件可以按照 BOM 自动过滤坐标文件，移除 BOM 中不存在、实际不贴装的元件，减少交付制造时出现“坐标文件元件缺少 BOM 数据”等提示。所有结果会汇总到同一交付目录，并生成 `Export_Report.txt`，方便直接发送给客户或制造商。

导出目录和文件名使用**当前板名**，因此同一个项目内包含多块 PCB 时不会再混用项目名。

原理图 PDF 按当前 PCB 的关联关系选择所属原理图，并合并该原理图的全部图页。多板、多版本工程不会按工程树顺序选择原理图；关联无法确认时会报告 PDF 导出失败。

导出前还可以设置制造要求：板厚（从当前 PCB 物理叠层读取，单位 mm，可手工修改）、阻焊颜色（默认绿色）、字符颜色（默认白色）、表面处理（默认无铅喷锡）、阻抗控制和自定义备注。扩展会生成两份内容相同的中英双语提醒文件：

- `00_制造要求_请先阅读.txt`
- `00_FABRICATION_REQUIREMENTS_READ_FIRST.txt`

这两份文件也会放入 Gerber ZIP，并将相同信息写进 `Export_Report.txt`。它们用于交付提醒，不会修改 Gerber 或自动填写嘉立创订单；投产前仍须在下单页面逐项确认。

## 功能演示

### 1. 从 PCB 顶部菜单一键启动

打开需要交付的 PCB，选择 **PCB 交付 → 一键导出**。

![从 EasyEDA Pro 的 PCB 交付菜单启动一键导出](./images/demo-menu.png)

### 2. 选择导出内容与制造要求

Gerber、BOM、坐标文件始终导出；可以组合选择 PDF、STEP、交互式 BOM、工程文件和 DRC，并设置板厚、颜色、表面处理、阻抗控制及自定义备注。

![PCB Delivery Export 导出设置及制造要求界面](./images/demo-settings.png)

### 3. 查看实时导出进度

导出过程中显示当前步骤与完成百分比，避免长时间处理时无响应提示。

![PCB Delivery Export 实时导出进度](./images/demo-progress.png)

## 使用方法

1. 在 EasyEDA Pro 的扩展管理器中导入 `.eext` 安装包。
2. 为扩展启用“外部交互”和“显示在顶部菜单”，然后重启 EasyEDA Pro。
3. 打开需要导出的 PCB。
4. 选择 **PCB 交付 → 一键导出**。
5. 填写输出目录、选择需要的组合，然后开始导出。

如需英文交互式 BOM，请先将 EasyEDA 的界面语言切换为 English。

### EasyEDA Pro 3.2.149 兼容说明

该版本没有文件夹路径选择和目录创建接口，因此扩展会隐藏无效的“浏览”按钮，要求手动粘贴现有目录的绝对路径，并将带有板名和日期前缀的文件安全地平铺到该目录。新版本客户端支持相关接口时，会创建 `板名_YYYYMMDD` 交付目录。

## 构建

```shell
npm install
npm run lint
npm run compile
npm run test:all
npm run build
```

安装包生成在 `build/dist/`。

## 作者

- kingmacth
- kingmacth@gmail.com

## 开源协议

本项目使用 [Apache License 2.0](./LICENSE)。
