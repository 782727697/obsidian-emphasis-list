import {
    ItemView,
    MarkdownView,
    Notice,
    Plugin,
    TFile,
    WorkspaceLeaf,
} from "obsidian";

const VIEW_TYPE_EMPHASIS_LIST = "emphasis-list-view";

interface EmphasisItem {
    text: string;
    from: number;
    to: number;
}

export default class EmphasisListPlugin extends Plugin {

    async onload() {
        this.registerView(
            VIEW_TYPE_EMPHASIS_LIST,
            (leaf) => new EmphasisListView(leaf, this)
        );

        this.addRibbonIcon("list", "打开加粗/倾斜列表", () => {
            void this.activateView();
        });

        this.addCommand({
            id: "open-emphasis-list",
            name: "打开加粗/倾斜列表",
            callback: () => void this.activateView(),
        });

        this.registerEvent(
            this.app.workspace.on("active-leaf-change", () => {
                this.refreshView();
            })
        );

        this.registerEvent(
            this.app.workspace.on("editor-change", () => {
                this.refreshView();
            })
        );

        this.registerEvent(
            this.app.workspace.on("file-open", () => {
                this.refreshView();
            })
        );
    }

    onunload() {
        // Obsidian 会自动卸载已注册的 View。
    }

    async activateView() {
        const existing = this.app.workspace.getLeavesOfType(
            VIEW_TYPE_EMPHASIS_LIST
        );

        const existingLeaf = existing[0];
        if (existingLeaf) {
            this.app.workspace.revealLeaf(existingLeaf);
            return;
        }

        const leaf = this.app.workspace.getRightLeaf(false);
        if (!leaf) {
            new Notice("无法创建右侧面板。");
            return;
        }

        await leaf.setViewState({
            type: VIEW_TYPE_EMPHASIS_LIST,
            active: true,
        });

        this.app.workspace.revealLeaf(leaf);
    }

    refreshView() {
        const leaves = this.app.workspace.getLeavesOfType(
            VIEW_TYPE_EMPHASIS_LIST
        );

        for (const leaf of leaves) {
            const view = leaf.view;
            if (view instanceof EmphasisListView) {
                view.refresh();
            }
        }
    }

    /**
     * 返回当前应展示的 Markdown 文件。
     * 用 getActiveFile()：焦点在本面板/侧栏时也会返回最近激活的笔记文件，
     * 不依赖“活动视图是不是 Markdown”。
     */
    getActiveFile(): TFile | null {
        return this.app.workspace.getActiveFile();
    }

    /**
     * 读取指定文件正文（尽量含未保存的编辑）。
     * - 优先从打开此文件的 Markdown 视图取 getViewData()（实时、含未保存改动）
     * - 否则/失败时回退 vault.read()（从磁盘读，阅读模式也可用）
     * 附带调试日志，便于确认正文是否读取成功。
     */
    async readSource(file: TFile): Promise<string> {
        // 1) 优先：此文件若有打开的 Markdown 视图，取其 current 内容
        const leaf = this.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => l.view instanceof MarkdownView && l.view.file === file);
        if (leaf?.view instanceof MarkdownView) {
            try {
                const live = leaf.view.getViewData();
                if (live) {
                    console.log(
                        "[emphasis-list] 读取正文 ← Markdown 视图，长度",
                        live.length
                    );
                    return live;
                }
            } catch (err) {
                console.warn(
                    "[emphasis-list] getViewData 失败，回退 vault.read：",
                    err
                );
            }
        }

        // 2) 回退：从磁盘/vault 读取
        try {
            const data = await this.app.vault.read(file);
            console.log(
                "[emphasis-list] 读取正文 ← vault.read，长度",
                data.length
            );
            return data;
        } catch (err) {
            console.error("[emphasis-list] vault.read 失败", err);
            return "";
        }
    }
}

class EmphasisListView extends ItemView {
    private plugin: EmphasisListPlugin;
    private container: HTMLElement;

    constructor(leaf: WorkspaceLeaf, plugin: EmphasisListPlugin) {
        super(leaf);
        this.plugin = plugin;
        this.container = this.contentEl.createDiv({
            cls: "emphasis-list",
        });
    }

    getViewType(): string {
        return VIEW_TYPE_EMPHASIS_LIST;
    }

    getDisplayText(): string {
        return "加粗 / 倾斜";
    }

    getIcon(): string {
        return "list";
    }

    async onOpen() {
        await this.render();
    }

    async onClose() {
        // Nothing to clean up.
    }

    refresh() {
        void this.render();
    }

    private async render() {
        this.container.empty();

        const header = this.container.createDiv({
            cls: "emphasis-list__header",
        });

        const file = this.plugin.getActiveFile();

        if (!file) {
            header.setText("当前没有打开 Markdown 页面");
            return;
        }

        header.setText(file.basename);

        const content = this.container.createDiv({
            cls: "emphasis-list__content",
        });

        // —— 调试：确认正文是否读取成功 ——
        console.log("[emphasis-list] 目标文件:", file.path);

        const source = await this.plugin.readSource(file);
        console.log(
            "[emphasis-list] 源长度:",
            source.length,
            "| 前120字:",
            JSON.stringify(source.slice(0, 120))
        );

        if (!source) {
            content.createDiv({ cls: "emphasis-list__empty" }).setText(
                "未能读取到正文内容"
            );
            return;
        }

        const bold = extractBold(source);
        const italic = extractItalic(source);
        const highlight = extractHighlight(source);

        console.log(
            "[emphasis-list] 提取数量 ->",
            JSON.stringify({
                加粗: bold.length,
                倾斜: italic.length,
                高亮: highlight.length,
            })
        );

        const jump = (from: number, to: number) => {
            const start = offsetToPosition(source, from);
            const end = offsetToPosition(source, to);
            const leaf = this.app.workspace
                .getLeavesOfType("markdown")
                .find(
                    (l) =>
                        l.view instanceof MarkdownView &&
                        l.view.file === file
                );
            if (leaf?.view instanceof MarkdownView) {
                leaf.view.setEphemeralState({
                    line: start.line,
                    start: start.ch,
                    end: end.ch,
                    focus: true,
                });
            } else {
                this.app.workspace.openLinkText(
                    file.path,
                    file.path,
                    undefined,
                    {
                        state: { file: file.path },
                        eState: {
                            line: start.line,
                            start: start.ch,
                            end: end.ch,
                            focus: true,
                        },
                        active: true,
                    }
                );
            }
        };

        content.appendChild(
            createSection(content, "加粗", bold, jump)
        );
        content.appendChild(
            createSection(content, "倾斜", italic, jump)
        );
        content.appendChild(
            createSection(content, "高亮", highlight, jump)
        );
    }
}

function createSection(
    parent: HTMLElement,
    title: string,
    items: EmphasisItem[],
    jump: (from: number, to: number) => void
): HTMLElement {
    const details = document.createElement("details");
    details.open = true;

    const summary = document.createElement("summary");
    summary.textContent = title;

    // 用原生 createElement：document.createSpan/createDiv 会自动挂到 document 根节点，
    // 但 document 只允许一个子元素（<html>），会抛 HierarchyRequestError。
    const count = document.createElement("span");
    count.className = "emphasis-list__count";
    count.textContent = `(${items.length})`;
    summary.appendChild(count);

    details.appendChild(summary);

    const itemsEl = document.createElement("div");
    itemsEl.className = "emphasis-list__items";

    if (items.length === 0) {
        const empty = itemsEl.createDiv({
            cls: "emphasis-list__empty",
        });
        empty.setText("没有找到");
    } else {
        for (const item of items) {
            const button = itemsEl.createEl("button", {
                cls: "emphasis-list__item",
            });

            button.textContent = item.text;

            button.addEventListener("click", () => {
                jump(item.from, item.to);
            });
        }
    }

    details.appendChild(itemsEl);
    return details;
}

/**
 * **text**
 * __text__
 *
 * 不处理跨行加粗。
 */
function extractBold(source: string): EmphasisItem[] {
    const result: EmphasisItem[] = [];

    const patterns = [
        /\*\*([^\n*]+?)\*\*/g,
        /__([^\n_]+?)__/g,
    ];

    for (const regex of patterns) {
        let match: RegExpExecArray | null;

        while ((match = regex.exec(source)) !== null) {
            const text = (match[1] ?? "").trim();
            if (!text) continue;

            // 排除 ***text*** 中被第二个规则误识别的情况
            const start = match.index;
            const end = start + match[0].length;

            if (source[start - 1] === "*" || source[end] === "*") {
                continue;
            }

            result.push({
                text,
                from: start,
                to: end,
            });
        }
    }

    return sortAndDeduplicate(result);
}

/**
 * *text*
 * _text_
 *
 * 避免把 **bold** / __bold__ 的内部内容当成 italic。
 */
function extractItalic(source: string): EmphasisItem[] {
    const result: EmphasisItem[] = [];

    const patterns = [
        /(?<!\*)\*([^*\n]+?)\*(?!\*)/g,
        /(?<!_)_([^_\n]+?)_(?!_)/g,
    ];

    for (const regex of patterns) {
        let match: RegExpExecArray | null;

        while ((match = regex.exec(source)) !== null) {
            const text = (match[1] ?? "").trim();
            if (!text) continue;

            result.push({
                text,
                from: match.index,
                to: match.index + match[0].length,
            });
        }
    }

    return sortAndDeduplicate(result);
}

/**
 * ==text==
 *
 * Obsidian 的高亮语法。
 */
function extractHighlight(source: string): EmphasisItem[] {
    const result: EmphasisItem[] = [];

    const patterns = [
        /==([^=\n]+?)==/g,
    ];

    for (const regex of patterns) {
        let match: RegExpExecArray | null;

        while ((match = regex.exec(source)) !== null) {
            const text = (match[1] ?? "").trim();
            if (!text) continue;

            result.push({
                text,
                from: match.index,
                to: match.index + match[0].length,
            });
        }
    }

    return sortAndDeduplicate(result);
}

function sortAndDeduplicate(items: EmphasisItem[]): EmphasisItem[] {
    items.sort((a, b) => a.from - b.from);

    const result: EmphasisItem[] = [];

    for (const item of items) {
        const previous = result[result.length - 1];

        if (
            previous &&
            previous.from === item.from &&
            previous.to === item.to
        ) {
            continue;
        }

        result.push(item);
    }

    return result;
}

function offsetToPosition(
    source: string,
    offset: number
): { line: number; ch: number } {
    const before = source.slice(0, offset);
    const line = before.split("\n").length - 1;
    const lastNewline = before.lastIndexOf("\n");
    const ch = offset - lastNewline - 1;

    return { line, ch };
}