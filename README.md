# agent-skills

**Agent Skills for legal work with Word, Excel and Chinese legal writing — written by someone who does legal work and got burned by AI editing client files.**

English · [中文](#中文)

These are `SKILL.md` skills for Claude Code (and other agents that load `SKILL.md` skills — I also run them in DeepSeek Harness and Gemini). Each one exists because an AI assistant made a specific mistake on a real document.

| Skill | What it stops the agent from doing |
|---|---|
| [`minimal-redline`](src/minimal-redline) | Rewriting a whole paragraph (or shredding a registration number into single characters) when it should mark a two-character change in Word track changes. Bundles [`redline.py`](https://github.com/Tomo000000/minimal-redline). |
| [`office-file-safety`](src/office-file-safety) | Opening a client's `.docx`/`.xlsx` with openpyxl / python-docx and saving it, which silently drops parts; reading raw Excel values instead of what the cell displays (`[DBNum2]` shows 1600000 as 壹佰陆拾万); inheriting hidden-text formatting on inserted words. |
| [`legal-de-ai`](src/legal-de-ai) | Writing Chinese legal text with AI tells: 「不是…而是…」, 首先/其次/综上所述, closing slogans, neat parallelisms, absolute claims. Rewrites it the way a lawyer would, without changing the meaning. |
| [`find-old-work`](src/find-old-work) | Guessing from memory when you ask "where's that thing I did for X last month". Searches project notes (`AGENTS.md`/`NEXT.md`), Spotlight (including Word/PDF text) and every past Claude Code and DeepSeek Harness conversation, and tracks down files that were moved. macOS, Node ≥ 22.15. |

## Install

```bash
git clone https://github.com/Tomo000000/agent-skills.git
cd agent-skills
sh install.sh                          # all skills -> ~/.claude/skills
sh install.sh ~/.claude/skills minimal-redline office-file-safety   # pick some
```

`minimal-redline` needs `pip install lxml`. `find-old-work` looks for project folders under `~/Desktop`, `~/Documents` and `~/tools`; set `FIND_OLD_WORK_ROOTS=/path/a:/path/b` to change that.

Skill instructions are in Chinese; the agents follow them fine whatever language you talk to them in.

## Also recommended

- [blader/humanizer](https://github.com/blader/humanizer) — the English counterpart of `legal-de-ai`; I use it alongside these.

## Credits

`legal-de-ai` is adapted from the de-AI skill for legal articles in [pa1nrui1/legal-skills](https://github.com/pa1nrui1/legal-skills) (MIT, see [its LICENSE](src/legal-de-ai/LICENSE)). Changes: removed the dependency on the original repo's controller skill, and the "inject personal style" step is off by default so client- and court-facing text stays formal.

## License

MIT (except `src/legal-de-ai`, which keeps its original MIT notice).

---

## 中文

**给 Claude Code 等 AI 助手用的法律工作技能（Word 修订、Office 文件、中文法律文字）。作者是做法律工作的，每个技能都来自 AI 在真实文件上犯过的错。**

- **minimal-redline**：Word 修订痕迹只标真正改动的词；信用代码、金额、日期、条款号整体替换。
- **office-file-safety**：不许用 openpyxl / python-docx 整份重写客户原件；读 Excel 看显示值（numFmt）；插入文字检查隐藏格式；改前备份。
- **legal-de-ai**：去掉中文法律文字的 AI 腔，改成律师自己写的样子，意思不变。改编自 pa1nrui1/legal-skills（MIT）。
- **find-old-work**：「上次给某某做的那个放哪了」——同时搜项目说明、Spotlight、Claude Code 和 DeepSeek Harness 的全部历史对话。

安装：`sh install.sh`（默认装到 `~/.claude/skills`）。英文文字去 AI 味推荐 [blader/humanizer](https://github.com/blader/humanizer)。
