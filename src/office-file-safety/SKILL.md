---
name: office-file-safety
description: 读取或修改 Word / Excel / PowerPoint 文件（.docx / .xlsx / .pptx）前必读，尤其是客户发来的合同、表格原件。规定只在原 zip 包内替换 XML、不用 openpyxl / python-docx / python-pptx 整份重写；读 Excel 要看显示值（numFmt）；插入文字后要检查隐藏格式；备份和脚本要放在项目 .backup/ 里。
---

# Office 文件安全修改

这些规矩都来自实际踩过的坑，错误曾直接出现在交给客户的文件里。

## 1. 不要用库整份重写客户原件
- **禁止**对客户发来的 docx、xlsx、pptx 用 openpyxl、python-docx、python-pptx 打开后再 `.save()`。整份重写会丢掉共享修订记录、页眉图片等私有部件，客户那边可能打不开。实际踩过的例子：一份销售合同的 xlsx 被 openpyxl 打开后重写，丢了部件。
- **正确做法**：解压原 zip 包，只替换要改的那个 XML part（如 `word/document.xml`、`xl/worksheets/sheet1.xml`），其他部件原样保留，再打包回去。
- 只有新建文件（不是改原件）时才可以用这些库生成。

## 2. 读 Excel 要看显示值，不是原始值
- 判断单元格"写的是什么"前，先查这个单元格的 numFmt（数字格式）。
- 例：`[DBNum2]` 会把 1600000 显示成"壹佰陆拾万"；货币格式只显示两位小数。
- 曾经因为只读了原始值，误判了"大写金额栏填的是阿拉伯数字"，备忘录和修订稿都错了。

## 3. 插入文字后检查格式
- 在 docx 里插入的文字会继承相邻 run 的格式，包括隐藏属性 `w:vanish`。插完要检查新 run 的 `w:rPr`，确认没有带上隐藏、删除线等不该有的格式。

## 4. 备份和脚本放在项目里
- 改原件之前，先把原件备份到项目的 `.backup/` 目录。
- 以后还要用的生成或修改脚本，放到 `.backup/scripts/`，不要只放在临时目录（临时目录会被清空）。

## 改完自检
- 用 `unzip -l` 对比新旧文件的部件清单，确认没有部件丢失。
- 能打开的话，在 Word 或 Excel 里打开确认一遍。

## 5. 做修订痕迹用 minimal-redline
- 在 docx 上留修订痕迹（修订稿、红线）时，一律按 `minimal-redline` 技能用脚本做，不要自己手写 w:ins / w:del。
