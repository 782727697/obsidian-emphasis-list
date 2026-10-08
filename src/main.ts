import {
    ItemView,
    MarkdownView,
    Notice,
    Plugin,
    WorkspaceLeaf,
} from "obsidian";

const VIEW_TYPE_EMPHASIS_LIST = "emphasis-list-view";

interface EmphasisItem {
    text: string;
    from: number;
    to: number;
}

export default class EmphasisListPlugin extends Plugin {
    private lastMarkdownView: MarkdownView | null = null;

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
            this.app.workspace.on("active-leaf-change", (leaf) => {
                // 记住最近聚焦的 Markdown 笔记，以便焦点切到本面板时仍能定位内容
                if (leaf?.view instanceof MarkdownView) {
                    this.lastMarkdownView = leaf.view;
                }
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

    getActiveMarkdownView(): MarkdownView | null {
        // 当前活动视图就是 Markdown 笔记时，直接使用并记忆它
        const active = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (active) {
            this.lastMarkdownView = active;
            return active;
        }

        // 活动视图是本面板（或其分支）时，回落到最后聚焦的 Markdown 笔记；
        // 若该笔记已被关闭，则视为没有 Markdown 页面。
        if (
            this.lastMarkdownView &&
            this.isMarkdownViewOpen(this.lastMarkdownView)
        ) {
            return this.lastMarkdownView;
        }

        this.lastMarkdownView = null;
        return null;
    }

    private isMarkdownViewOpen(view: MarkdownView): boolean {
        return this.app.workspace
            .getLeavesOfType("markdown")
            .some((leaf) => leaf.view === view);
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
        this.render();
    }

    async onClose() {
        // Nothing to clean up.
    }

    refresh() {
        this.render();
    }

    private render() {
        this.container.empty();

        const header = this.container.createDiv({
            cls: "emphasis-list__header",
        });

        const activeView = this.plugin.getActiveMarkdownView();

        if (!activeView) {
            header.setText("当前没有打开 Markdown 页面");
            return;
        }

        const file = activeView.file;
        header.setText(file ? file.basename : "当前页面");

        const content = this.container.createDiv({
            cls: "emphasis-list__content",
        });

        // 用 getViewData() 而非 editor.getValue()：阅读模式下 editor 不可依赖
        const source = activeView.getViewData();

        const bold = extractBold(source);
        const italic = extractItalic(source);
        const highlight = extractHighlight(source);

        content.appendChild(
            createSection(
                content,
                "加粗",
                bold,
                activeView
            )
        );

        content.appendChild(
            createSection(
                content,
                "倾斜",
                italic,
                activeView
            )
        );

        content.appendChild(
            createSection(
                content,
                "高亮",
                highlight,
                activeView
            )
        );
    }
}

function createSection(
    parent: HTMLElement,
    title: string,
    items: EmphasisItem[],
    view: MarkdownView
): HTMLElement {
    const details = document.createElement("details");
    details.open = true;

    const summary = document.createElement("summary");
    summary.textContent = title;

    const count = document.createSpan({
        cls: "emphasis-list__count",
    });
    count.textContent = `(${items.length})`;
    summary.appendChild(count);

    details.appendChild(summary);

    const itemsEl = document.createDiv({
        cls: "emphasis-list__items",
    });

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
                // 用 ephemeral state 定位：源码/阅读模式都生效，
                // 不依赖 editor（阅读模式下 editor 不可用）。
                const source = view.getViewData();
                const start = offsetToPosition(source, item.from);
                const end = offsetToPosition(source, item.to);
                view.setEphemeralState({
                    line: start.line,
                    start: start.ch,
                    end: end.ch,
                    focus: true,
                });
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