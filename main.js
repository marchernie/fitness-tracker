const { Plugin, PluginSettingTab, Setting, Modal, Notice, requestUrl, MarkdownRenderChild } = require("obsidian");

const MONTHS = [
	"Январь", "Февраль", "Март", "Апрель",
	"Май", "Июнь", "Июль", "Август",
	"Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];

const MONTHS_SHORT = [
	"Янв", "Фев", "Мар", "Апр",
	"Май", "Июн", "Июл", "Авг",
	"Сен", "Окт", "Ноя", "Дек"
];

const DEFAULT_SETTINGS = {
	fitstarsUrl: "https://fitstars.ru",
	minWorkoutsPerMonth: 12,
	defaultWorkoutMinutes: 45,
	targetWeight: 58,
	targetChest: 88,
	targetWaist: 64,
	targetHips: 92
};

const SVG_NS = "http://www.w3.org/2000/svg";


const PENCIL_SVG = `<svg xmlns="${SVG_NS}" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>`;

function extractYearFromFile(file, sourcePath = "") {
	const candidates = [
		file && file.basename,
		file && file.name,
		file && file.path,
		sourcePath
	].filter(Boolean);

	for (const str of candidates) {
		const decoded = (() => {
			try {
				return decodeURIComponent(str);
			} catch (_) {
				return str;
			}
		})();
		const match = decoded.match(/(?:^|\D)(20\d{2}|19\d{2})(?:\D|$)/);
		if (match) {
			return parseInt(match[1], 10);
		}
	}

	return new Date().getFullYear();
}

function createEmptyYearData(year) {
	const months = {};
	for (let i = 0; i < 12; i++) {
		months[i] = {
			weight: null,
			chest: null,
			waist: null,
			hips: null,
			workouts: 0,
			minutes: 0
		};
	}
	return {
		year: year || new Date().getFullYear(),
		videoUrl: "",
		months
	};
}

function parseNumberVal(raw) {
	if (raw === null || raw === undefined) return null;
	const cleaned = String(raw).trim().replace(",", ".");
	if (cleaned === "" || cleaned === "—" || cleaned === "-" || cleaned === "null") return null;
	const num = parseFloat(cleaned);
	return isNaN(num) ? null : num;
}

function parseMarkdownNote(content, file, sourcePath = "") {
	const year = extractYearFromFile(file, sourcePath);
	const data = createEmptyYearData(year);
	if (!content) return data;

	const bodyWithoutFm = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
	const lines = bodyWithoutFm.split(/\r?\n/);

	let currentSection = "";
	let hasHeadingFormat = false;

	for (const line of lines) {
		const trimmed = line.trim();
		const h2Match = trimmed.match(/^##\s+(.+)$/);
		if (h2Match) {
			hasHeadingFormat = true;
			currentSection = h2Match[1].trim();
			continue;
		}

		if (currentSection.toLowerCase() === "ежедневная утренняя зарядка") {
			const urlMatch = trimmed.match(/(https?:\/\/\S+)/i);
			if (urlMatch) data.videoUrl = urlMatch[1].trim();
			continue;
		}

		const monthIdx = MONTHS.findIndex((m) => m.toLowerCase() === currentSection.toLowerCase());
		if (monthIdx !== -1 && trimmed.startsWith("-")) {
			const kvMatch = trimmed.match(/^-\s*([^:]+):\s*(.*)$/);
			if (kvMatch) {
				const key = kvMatch[1].trim().toLowerCase();
				const val = kvMatch[2].trim();
				if (key.startsWith("вес")) data.months[monthIdx].weight = parseNumberVal(val);
				else if (key.startsWith("грудь") || key.includes("груди")) data.months[monthIdx].chest = parseNumberVal(val);
				else if (key.startsWith("талия") || key.includes("талии")) data.months[monthIdx].waist = parseNumberVal(val);
				else if (key.startsWith("бедра") || key.includes("бедер")) data.months[monthIdx].hips = parseNumberVal(val);
				else if (key.startsWith("трениров")) data.months[monthIdx].workouts = Math.max(0, Math.round(parseNumberVal(val) || 0));
				else if (key.startsWith("минут")) data.months[monthIdx].minutes = Math.max(0, Math.round(parseNumberVal(val) || 0));
			}
		}
	}

	if (!hasHeadingFormat) {
		const vidBodyMatch = bodyWithoutFm.match(/^(?:>\s*)?Видео:\s*(https?:\/\/\S+)/im);
		if (vidBodyMatch) data.videoUrl = vidBodyMatch[1].trim();

		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed.startsWith("|")) continue;
			const cells = trimmed.split("|").slice(1, -1).map((c) => c.trim());
			if (cells.length < 7) continue;
			const mIdx = MONTHS.findIndex((m) => m.toLowerCase() === cells[0].toLowerCase());
			if (mIdx === -1) continue;

			data.months[mIdx] = {
				weight: parseNumberVal(cells[1]),
				chest: parseNumberVal(cells[2]),
				waist: parseNumberVal(cells[3]),
				hips: parseNumberVal(cells[4]),
				workouts: Math.max(0, Math.round(parseNumberVal(cells[5]) || 0)),
				minutes: Math.max(0, Math.round(parseNumberVal(cells[6]) || 0))
			};
		}
	}

	return data;
}

function buildMarkdownFromData(originalContent, data) {
	let frontmatter = "";
	const fmMatch = originalContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (fmMatch) {
		const fmLines = fmMatch[1]
			.split(/\r?\n/)
			.filter((l) => !/^(video-url|videoUrl|video):/.test(l.trim()));
		frontmatter = `---\n${fmLines.join("\n")}\n---\n\n`;
	} else {
		frontmatter = `---\nfitness-tracker: true\n---\n\n`;
	}

	const sections = [];
	sections.push(`## Ежедневная утренняя зарядка\n${data.videoUrl ? data.videoUrl : "—"}`);
	sections.push(`## Активность по месяцам`);
	sections.push(`## Динамика параметров тела`);

	for (let i = 0; i < 12; i++) {
		const m = data.months[i];
		const w = m.weight !== null && m.weight !== undefined ? m.weight : "—";
		const c = m.chest !== null && m.chest !== undefined ? m.chest : "—";
		const wa = m.waist !== null && m.waist !== undefined ? m.waist : "—";
		const h = m.hips !== null && m.hips !== undefined ? m.hips : "—";
		const wo = m.workouts || 0;
		const mi = m.minutes || 0;

		sections.push(
			`## ${MONTHS[i]}\n` +
			`- Вес: ${w}\n` +
			`- Грудь: ${c}\n` +
			`- Талия: ${wa}\n` +
			`- Бедра: ${h}\n` +
			`- Тренировки: ${wo}\n` +
			`- Минуты: ${mi}`
		);
	}

	return frontmatter + sections.join("\n\n") + "\n";
}

function formatDuration(totalMinutes) {
	const mins = Math.round(totalMinutes || 0);
	if (mins <= 0) return "0 мин";
	const h = Math.floor(mins / 60);
	const m = mins % 60;
	if (h === 0) return `${m} мин`;
	if (m === 0) return `${h} ч`;
	return `${h} ч ${m} мин`;
}

function formatDelta(val, unit = "") {
	if (val === null || val === undefined || isNaN(val) || Math.abs(val) < 0.01) return null;
	const rounded = Math.round(val * 10) / 10;
	const sign = rounded > 0 ? "+" : "";
	return `${sign}${rounded}${unit ? " " + unit : ""}`;
}

class AddWorkoutModal extends Modal {
	constructor(app, monthName, defaultMinutes, onSubmit) {
		super(app);
		this.monthName = monthName;
		this.defaultMinutes = defaultMinutes || 45;
		this.onSubmit = onSubmit;
		this.unit = "min";
		this.amount = String(this.defaultMinutes);
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ft-modal");

		contentEl.createEl("h3", { text: `Добавить тренировку — ${this.monthName}` });

		const row = contentEl.createDiv({ cls: "ft-modal-row" });
		const input = row.createEl("input", {
			type: "number",
			value: this.amount,
			cls: "ft-modal-input"
		});
		input.step = "any";
		input.min = "1";

		const select = row.createEl("select", { cls: "ft-modal-select" });
		select.createEl("option", { value: "min", text: "минут" });
		select.createEl("option", { value: "hours", text: "часов" });

		select.addEventListener("change", () => {
			this.unit = select.value;
			if (this.unit === "hours" && Number(input.value) >= 15) {
				input.value = String(Math.round((Number(input.value) / 60) * 10) / 10);
			} else if (this.unit === "min" && Number(input.value) <= 5) {
				input.value = String(Math.round(Number(input.value) * 60));
			}
		});

		const presets = contentEl.createDiv({ cls: "ft-modal-presets" });
		[
			{ label: "30 мин", val: 30, unit: "min" },
			{ label: "45 мин", val: 45, unit: "min" },
			{ label: "1 час", val: 1, unit: "hours" },
			{ label: "1.5 часа", val: 1.5, unit: "hours" }
		].forEach((p) => {
			const btn = presets.createEl("button", { text: p.label, cls: "ft-chip-btn" });
			btn.addEventListener("click", () => {
				select.value = p.unit;
				this.unit = p.unit;
				input.value = String(p.val);
			});
		});

		const actions = contentEl.createDiv({ cls: "ft-modal-actions" });
		const cancelBtn = actions.createEl("button", { text: "Отмена", cls: "ft-btn-secondary" });
		cancelBtn.addEventListener("click", () => this.close());

		const saveBtn = actions.createEl("button", { text: "Добавить", cls: "ft-btn-primary" });
		const submit = () => {
			const raw = parseFloat(input.value.replace(",", "."));
			if (isNaN(raw) || raw <= 0) {
				new Notice("Укажите корректную длительность тренировки");
				return;
			}
			const mins = this.unit === "hours" ? Math.round(raw * 60) : Math.round(raw);
			this.onSubmit(mins);
			this.close();
		};

		saveBtn.addEventListener("click", submit);
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") submit();
		});

		setTimeout(() => input.focus(), 30);
	}

	onClose() {
		this.contentEl.empty();
	}
}

class VideoUrlModal extends Modal {
	constructor(app, currentUrl, onSave) {
		super(app);
		this.currentUrl = currentUrl || "";
		this.onSave = onSave;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ft-modal");

		contentEl.createEl("h3", { text: "Ежедневная утренняя зарядка — ссылка" });
		contentEl.createEl("p", {
			text: "Вставьте публичную ссылку на видеофайл Яндекс.Диска (например, https://yandex.ru...). Ссылка сохранится в секции заметки.",
			cls: "ft-modal-hint"
		});

		const input = contentEl.createEl("input", {
			type: "text",
			value: this.currentUrl,
			placeholder: "https://yandex.ru...",
			cls: "ft-modal-input ft-full-width"
		});

		const actions = contentEl.createDiv({ cls: "ft-modal-actions" });
		if (this.currentUrl) {
			const clearBtn = actions.createEl("button", { text: "Удалить видео", cls: "ft-btn-danger" });
			clearBtn.addEventListener("click", () => {
				this.onSave("");
				this.close();
			});
		}

		const cancelBtn = actions.createEl("button", { text: "Отмена", cls: "ft-btn-secondary" });
		cancelBtn.addEventListener("click", () => this.close());

		const saveBtn = actions.createEl("button", { text: "Сохранить", cls: "ft-btn-primary" });
		saveBtn.addEventListener("click", () => {
			this.onSave(input.value.trim());
			this.close();
		});

		setTimeout(() => input.focus(), 30);
	}

	onClose() {
		this.contentEl.empty();
	}
}

class FitnessSectionRenderChild extends MarkdownRenderChild {
	constructor(containerEl, plugin, file, sectionType, monthIdx = -1) {
		super(containerEl);
		this.plugin = plugin;
		this.file = file;
		this.sectionType = sectionType;
		this.monthIdx = monthIdx;
	}

	async onload() {
		await this.render();
		this.registerEvent(
			this.plugin.app.vault.on("modify", async (modifiedFile) => {
				if (modifiedFile.path === this.file.path && !this.plugin.isSelfSaving) {
					await this.render();
				}
			})
		);
		this.registerEvent(
			this.plugin.app.vault.on("rename", async (renamedFile) => {
				if (renamedFile.path === this.file.path) {
					this.file = renamedFile;
					await this.render();
				}
			})
		);
	}

	async render() {
		const liveFile = this.plugin.app.vault.getAbstractFileByPath(this.file.path) || this.file;
		this.file = liveFile;
		const content = await this.plugin.app.vault.read(liveFile);
		const data = parseMarkdownNote(content, liveFile, liveFile.path);

		this.containerEl.empty();
		this.containerEl.addClass("ft-section-host");
		this.containerEl.addClass("ft-mounted");

		const saveHandler = async (updatedData) => {
			await this.plugin.saveAndRefreshAll(liveFile, updatedData);
		};

		if (this.sectionType === "video") {
			const topHost = this.containerEl.createDiv({ cls: "ft-top-host" });
			this.plugin.renderTopSection(topHost, data, liveFile);

			const videoHost = this.containerEl.createDiv({ cls: "ft-video-host" });
			this.plugin.renderVideoSection(videoHost, data, saveHandler);
		} else if (this.sectionType === "activity") {
			this.plugin.renderActivitySection(this.containerEl, data);
		} else if (this.sectionType === "body") {
			this.plugin.renderBodySection(this.containerEl, data);
		} else if (this.sectionType === "months-panel") {
			this.plugin.renderMonthsPanel(this.containerEl, data, saveHandler);
		}
	}
}

class FitnessTrackerPlugin extends Plugin {
	async onload() {
		await this.loadSettings();
		this.videoCache = new Map();
		this.isSelfSaving = false;
		this.activeChildren = new Set();
		this.migratingPaths = new Set();
		this.selectedMonthIdx = new Date().getMonth();
		this.monthsSectionCollapsed = false;
		this.addSettingTab(new FitnessTrackerSettingTab(this.app, this));

		this.registerMarkdownPostProcessor(async (el, ctx) => {
			if (!ctx || !ctx.sourcePath) return;

			const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
			if (!file) return;

			const cache = this.app.metadataCache.getFileCache(file);
			const fm = cache && cache.frontmatter;
			const rawText = await this.app.vault.read(file);

			if (!fm) {
				const isFitnessInRaw = /^---[\s\S]*?(?:fitness-tracker|fintess-tracker):\s*true[\s\S]*?---/m.test(rawText);
				if (!isFitnessInRaw) return;
			} else {
				const isFitnessNote = fm["fitness-tracker"] === true || fm["fintess-tracker"] === true;
				if (!isFitnessNote) return;
			}

			if (el.dataset.ftProcessed === "1") return;
			el.dataset.ftProcessed = "1";

			const bodyOnly = rawText.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
			const hasHeadings = /^##\s+/m.test(bodyOnly);


			if (!hasHeadings) {
				if (!this.migratingPaths.has(file.path) && !this.isSelfSaving) {
					this.migratingPaths.add(file.path);
					const parsed = parseMarkdownNote(rawText, file, file.path);
					this.isSelfSaving = true;
					try {
						await this.app.vault.modify(file, buildMarkdownFromData(rawText, parsed));
					} finally {
						setTimeout(() => {
							this.isSelfSaving = false;
							this.migratingPaths.delete(file.path);
						}, 500);
					}
				}
				el.empty();
				el.style.display = "none";
				return;
			}

			const headingEl = el.querySelector("h2");
			if (headingEl) {
				const titleText = headingEl.textContent.trim();
				const lower = titleText.toLowerCase();

				let type = null;
				let mIdx = -1;

				if (lower === "ежедневная утренняя зарядка") {
					type = "video";
				} else if (lower === "активность по месяцам") {
					type = "activity";
				} else if (lower === "динамика параметров тела") {
					type = "body";
				} else {
					mIdx = MONTHS.findIndex((m) => m.toLowerCase() === lower);
					if (mIdx === 0) {
						type = "months-panel";
					} else if (mIdx > 0) {
						el.empty();
						el.style.display = "none";
						return;
					}
				}

				if (type) {
					const child = new FitnessSectionRenderChild(el, this, file, type, mIdx);
					this.trackChild(child);
					ctx.addChild(child);
				}

			} else {
				el.empty();
				el.style.display = "none";
			}
		});
			this.app.workspace.onLayoutReady(() => {
			setTimeout(() => this.refreshOpenFitnessViews(), 150);
		});
		this.refreshOpenFitnessViews();
	}

	refreshOpenFitnessViews() {
		this.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (view && view.getViewType && view.getViewType() === "markdown" && view.file) {
				const cache = this.app.metadataCache.getFileCache(view.file);
				const fm = cache && cache.frontmatter;
				if (fm && (fm["fitness-tracker"] === true || fm["fintess-tracker"] === true)) {
					if (view.previewMode && typeof view.previewMode.rerender === "function") {
						view.previewMode.rerender(true);
					}
				}
			}
		});
	}

	trackChild(child) {
		this.activeChildren.add(child);
		const origUnload = child.onunload.bind(child);
		child.onunload = () => {
			this.activeChildren.delete(child);
			origUnload();
		};
	}
			async saveAndRefreshAll(file, updatedData) {
		if (this.selfSaveTimer) clearTimeout(this.selfSaveTimer);
		this.isSelfSaving = true;

		const scrollStates = [];
		document.querySelectorAll(".markdown-preview-view").forEach((viewEl) => {
			if (viewEl.querySelector(".ft-mounted")) {
				scrollStates.push({ el: viewEl, top: viewEl.scrollTop });
			}
		});

		const restoreScroll = () => {
			scrollStates.forEach(({ el, top }) => {
				if (el && top > 0) {
					el.scrollTop = top;
				}
			});
		};

		try {
			const latestRaw = await this.app.vault.read(file);
			const nextMarkdown = buildMarkdownFromData(latestRaw, updatedData);
			await this.app.vault.modify(file, nextMarkdown);

			for (const child of this.activeChildren) {
				if (child.file && child.file.path === file.path) {
					if (child.sectionType === "video") {
						const topHost = child.containerEl.querySelector(".ft-top-host");
						if (topHost) {
							topHost.empty();
							this.renderTopSection(topHost, updatedData, file);
						}
						continue;
					}
					if (child.sectionType === "months-panel") {
						child.containerEl.empty();
						this.renderMonthsPanel(child.containerEl, updatedData, async (nextData) => {
							await this.saveAndRefreshAll(file, nextData);
						});
						continue;
					}
					await child.render();
				}
			}

			restoreScroll();
			requestAnimationFrame(restoreScroll);
			setTimeout(restoreScroll, 50);
			setTimeout(restoreScroll, 150);
			setTimeout(restoreScroll, 300);
		} finally {
			this.selfSaveTimer = setTimeout(() => {
				this.isSelfSaving = false;
			}, 1200);
		}
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	async resolveYandexDiskVideo(publicUrl) {
		if (!publicUrl) return null;
		if (this.videoCache.has(publicUrl)) {
			return this.videoCache.get(publicUrl);
		}

		try {
			const apiUrl = "https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=" + encodeURIComponent(publicUrl);
			const resp = await requestUrl({ url: apiUrl, method: "GET" });
			if (resp.status === 200 && resp.json && resp.json.href) {
				this.videoCache.set(publicUrl, resp.json.href);
				return resp.json.href;
			}
		} catch (err) {
			console.warn("Yandex Disk direct stream resolution failed, fallback to iframe:", err);
		}
		return null;
	}

	getReferenceMonthIndex(data) {
		const now = new Date();
		const currentCalendarYear = now.getFullYear();
		const currentCalendarMonth = now.getMonth();

		if (data.year < currentCalendarYear) {
			for (let i = 11; i >= 0; i--) {
				const m = data.months[i];
				if (m.weight !== null || m.chest !== null || m.waist !== null || m.hips !== null) {
					return i;
				}
			}
			return 11;
		}

		const maxIdx = data.year === currentCalendarYear ? currentCalendarMonth : 11;
		for (let i = maxIdx; i >= 0; i--) {
			const m = data.months[i];
			if (m.weight !== null || m.chest !== null || m.waist !== null || m.hips !== null) {
				return i;
			}
		}

		return maxIdx;
	}

	computeGoalStats(data) {
		const refMonthIdx = this.getReferenceMonthIndex(data);
		const refMonthData = data.months[refMonthIdx] || {};

		const metrics = [
			{ key: "weight", label: "Вес", unit: "кг", target: Number(this.settings.targetWeight) || null },
			{ key: "chest", label: "Грудь", unit: "см", target: Number(this.settings.targetChest) || null },
			{ key: "waist", label: "Талия", unit: "см", target: Number(this.settings.targetWaist) || null },
			{ key: "hips", label: "Бедра", unit: "см", target: Number(this.settings.targetHips) || null }
		];

		return metrics.map((m) => {
			let firstVal = null;
			for (let i = 0; i <= refMonthIdx; i++) {
				const v = data.months[i][m.key];
				if (v !== null && v !== undefined && v !== "" && !isNaN(Number(v))) {
					firstVal = Number(v);
					break;
				}
			}

			let currentVal = null;
			const directVal = refMonthData[m.key];
			if (directVal !== null && directVal !== undefined && directVal !== "" && !isNaN(Number(directVal))) {
				currentVal = Number(directVal);
			} else {
				for (let i = refMonthIdx; i >= 0; i--) {
					const v = data.months[i][m.key];
					if (v !== null && v !== undefined && v !== "" && !isNaN(Number(v))) {
						currentVal = Number(v);
						break;
					}
				}
			}

			let changeFromStart = null;
			if (firstVal !== null && currentVal !== null) {
				changeFromStart = Math.round((currentVal - firstVal) * 10) / 10;
			}

			let remainingToTarget = null;
			let progressPct = 0;
			if (currentVal !== null && m.target !== null) {
				remainingToTarget = Math.round((currentVal - m.target) * 10) / 10;
				if (firstVal !== null && Math.abs(firstVal - m.target) > 0.01) {
					const totalWay = firstVal - m.target;
					const doneWay = firstVal - currentVal;
					progressPct = Math.max(0, Math.min(100, Math.round((doneWay / totalWay) * 100)));
				} else if (Math.abs(currentVal - m.target) <= 0.1) {
					progressPct = 100;
				}
			}

			return {
				...m,
				firstVal,
				currentVal,
				changeFromStart,
				remainingToTarget,
				progressPct
			};
		});
	}

	renderTopSection(container, data, file) {
		const displayYear = extractYearFromFile(file, file ? file.path : "");
		data.year = displayYear;

		const wrap = container.createDiv({ cls: "ft-top-wrap" });

		let totalWorkouts = 0;
		let totalMinutes = 0;
		for (let i = 0; i < 12; i++) {
			totalWorkouts += Number(data.months[i].workouts) || 0;
			totalMinutes += Number(data.months[i].minutes) || 0;
		}

		const header = wrap.createDiv({ cls: "ft-header" });
		const titleBlock = header.createDiv({ cls: "ft-title-block" });
		titleBlock.createEl("div", { text: `Фитнес-трекер ${displayYear}`, cls: "ft-title" });
		titleBlock.createEl("div", {
			text: `Всего за год: ${totalWorkouts} трен. · ${formatDuration(totalMinutes)}`,
			cls: "ft-subtitle"
		});

		const headerActions = header.createDiv({ cls: "ft-header-actions" });
		const fitstarsBtn = headerActions.createEl("a", {
			text: "Перейти на FitStars ↗",
			href: this.settings.fitstarsUrl || "https://fitstars.ru",
			cls: "ft-fitstars-btn"
		});
		fitstarsBtn.setAttr("target", "_blank");
		fitstarsBtn.setAttr("rel", "noopener noreferrer");

		const goalStats = this.computeGoalStats(data);
		const goalsGrid = wrap.createDiv({ cls: "ft-goals-grid" });

		goalStats.forEach((g) => {
			const card = goalsGrid.createDiv({ cls: "ft-goal-card" });

			const top = card.createDiv({ cls: "ft-goal-top" });
			top.createSpan({ text: g.label, cls: "ft-goal-name" });

			const deltaStr = g.changeFromStart !== null ? formatDelta(g.changeFromStart, g.unit) : null;
			if (deltaStr) {
				const badge = top.createSpan({
					text: deltaStr,
					cls: `ft-badge ${g.changeFromStart <= 0 ? "ft-badge-sage" : "ft-badge-terra"}`
				});
				badge.title = "Динамика с начала года";
			} else {
				top.createSpan({ text: "—", cls: "ft-badge ft-badge-empty" });
			}

			const mid = card.createDiv({ cls: "ft-goal-mid" });
			mid.createSpan({
				text: g.currentVal !== null ? `${g.currentVal} ${g.unit}` : "—",
				cls: "ft-goal-current"
			});
			mid.createSpan({
				text: g.target !== null ? `→ ${g.target} ${g.unit}` : "",
				cls: "ft-goal-target"
			});

			const bottom = card.createDiv({ cls: "ft-goal-bottom" });
			if (g.currentVal !== null && g.target !== null) {
				const diff = g.remainingToTarget;
				let remText = "";
				if (Math.abs(diff) <= 0.1) {
					remText = "Цель достигнута";
				} else if (diff > 0) {
					remText = `Осталось ${diff} ${g.unit}`;
				} else {
					remText = `Осталось +${Math.abs(diff)} ${g.unit}`;
				}
				bottom.createSpan({ text: remText, cls: "ft-goal-rem" });
			} else {
				bottom.createSpan({ text: "—", cls: "ft-goal-rem" });
			}

			const bar = card.createDiv({ cls: "ft-progress-track" });
			const fill = bar.createDiv({ cls: "ft-progress-fill" });
			fill.style.width = `${g.currentVal !== null && g.target !== null ? g.progressPct : 0}%`;
		});
	}

	renderVideoSection(container, data, onSave) {
		const videoSection = container.createDiv({ cls: "ft-section ft-video-section" });
		const videoHeader = videoSection.createDiv({ cls: "ft-section-header" });
		videoHeader.createSpan({ text: "Ежедневная утренняя зарядка", cls: "ft-section-title" });

		const videoControls = videoHeader.createDiv({ cls: "ft-video-controls" });
		const editVideoBtn = videoControls.createEl("button", {
			cls: "ft-icon-btn",
			attr: {
				"aria-label": data.videoUrl ? "Изменить ссылку на видео" : "Добавить ссылку на видео",
				title: data.videoUrl ? "Изменить ссылку на видео" : "Добавить ссылку на видео"
			}
		});
		editVideoBtn.innerHTML = PENCIL_SVG;
		editVideoBtn.addEventListener("click", () => {
			new VideoUrlModal(this.app, data.videoUrl, async (newUrl) => {
				data.videoUrl = newUrl;
				await onSave(data);
				container.empty();
				this.renderVideoSection(container, data, onSave);
			}).open();
		});

		const playerContainer = videoSection.createDiv({ cls: "ft-video-box" });
		if (!data.videoUrl) {
			playerContainer.addClass("is-empty");
			playerContainer.createDiv({
				text: "Нажмите на иконку карандаша справа, чтобы добавить ссылку на видео с Яндекс.Диска",
				cls: "ft-video-placeholder"
			});
		} else {
			playerContainer.removeClass("is-empty");
			const cachedDirect = this.videoCache.get(data.videoUrl);
			if (cachedDirect) {
				const videoEl = playerContainer.createEl("video", { cls: "ft-video-player" });
				videoEl.src = cachedDirect;
				videoEl.controls = true;
				videoEl.preload = "metadata";
				videoEl.setAttribute("playsinline", "");
			} else {
				playerContainer.createDiv({
					text: "Загрузка видеоплеера Яндекс.Диска...",
					cls: "ft-video-placeholder"
				});

				this.resolveYandexDiskVideo(data.videoUrl).then((directUrl) => {
					playerContainer.empty();
					if (directUrl) {
						const videoEl = playerContainer.createEl("video", { cls: "ft-video-player" });
						videoEl.src = directUrl;
						videoEl.controls = true;
						videoEl.preload = "metadata";
						videoEl.setAttribute("playsinline", "");
					} else {
						const iframe = playerContainer.createEl("iframe", { cls: "ft-video-iframe" });
						iframe.src = data.videoUrl;
						iframe.setAttribute("allowfullscreen", "true");
						iframe.setAttribute("frameborder", "0");
					}
				});
			}
		}
	}

	renderActivitySection(container, data) {
		const activityChartCard = container.createDiv({ cls: "ft-section ft-chart-card" });
		const actHeader = activityChartCard.createDiv({ cls: "ft-section-header" });
		actHeader.createSpan({ text: "Активность по месяцам", cls: "ft-section-title" });
		this.renderActivityChart(activityChartCard, data);
	}

	renderBodySection(container, data) {
		const bodyChartCard = container.createDiv({ cls: "ft-section ft-chart-card" });
		const bodyHeader = bodyChartCard.createDiv({ cls: "ft-section-header" });
		bodyHeader.createSpan({ text: "Динамика параметров тела", cls: "ft-section-title" });
		this.renderBodyChart(bodyChartCard, data);
	}

			renderMonthsPanel(container, data, onSave) {
		const section = container.createDiv({ cls: "ft-section ft-months-section" });

		const header = section.createDiv({ cls: "ft-section-header ft-collapsible-header" });
		const leftTitle = header.createDiv({ cls: "ft-collapsible-title-wrap" });
		leftTitle.createSpan({
			text: this.monthsSectionCollapsed ? "▸" : "▾",
			cls: "ft-chevron"
		});
		leftTitle.createSpan({ text: "Тренировки и замеры по месяцам", cls: "ft-section-title" });

		const headerRight = header.createDiv({ cls: "ft-months-header-actions" });
		const addWorkoutHeaderBtn = headerRight.createEl("button", {
			text: "+ Добавить тренировку",
			cls: "ft-mode-toggle-btn"
		});

		addWorkoutHeaderBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			const idx = this.selectedMonthIdx;
			new AddWorkoutModal(
				this.app,
				MONTHS[idx],
				this.settings.defaultWorkoutMinutes,
				async (addedMinutes) => {
					data.months[idx].workouts = (Number(data.months[idx].workouts) || 0) + 1;
					data.months[idx].minutes = (Number(data.months[idx].minutes) || 0) + addedMinutes;
					await onSave(data);
				}
			).open();
		});

		header.addEventListener("click", () => {
			this.monthsSectionCollapsed = !this.monthsSectionCollapsed;
			container.empty();
			this.renderMonthsPanel(container, data, onSave);
		});

		if (this.monthsSectionCollapsed) return;

		const body = section.createDiv({ cls: "ft-months-body" });

		const tabs = body.createDiv({ cls: "ft-month-tabs" });
		const minGoal = Number(this.settings.minWorkoutsPerMonth) || 12;

		MONTHS_SHORT.forEach((shortName, idx) => {
			const m = data.months[idx];
			const isGoalMet = (Number(m.workouts) || 0) >= minGoal;
			const isActive = idx === this.selectedMonthIdx;

			const tab = tabs.createEl("button", {
				cls: `ft-month-tab ${isActive ? "is-active" : ""} ${isGoalMet ? "is-goal-met" : ""}`
			});
			tab.createSpan({ text: shortName, cls: "ft-tab-name" });
			tab.createSpan({
				text: isGoalMet ? "✓" : `${m.workouts || 0}`,
				cls: "ft-tab-badge"
			});

			tab.addEventListener("click", () => {
				this.selectedMonthIdx = idx;
				container.empty();
				this.renderMonthsPanel(container, data, onSave);
			});
		});

		const singleHost = body.createDiv({ cls: "ft-single-month-host" });
		this.renderMonthCard(singleHost, data, this.selectedMonthIdx, onSave);
	}

		renderMonthCard(container, data, i, onSave) {
		const mData = data.months[i];
		const currentCalYear = new Date().getFullYear();
		const currentCalMonth = new Date().getMonth();
		const isCurrentMonth = data.year === currentCalYear && i === currentCalMonth;

		const card = container.createDiv({
			cls: `ft-month-card ${isCurrentMonth ? "ft-month-card-current" : ""}`
		});

		const mHead = card.createDiv({ cls: "ft-month-head" });
		mHead.createSpan({ text: MONTHS[i], cls: "ft-month-name" });

		const isGoalMet = (Number(mData.workouts) || 0) >= (Number(this.settings.minWorkoutsPerMonth) || 12);
		mHead.createSpan({
			text: isGoalMet ? "Цель ✓" : `${mData.workouts || 0} / ${this.settings.minWorkoutsPerMonth}`,
			cls: `ft-pill ${isGoalMet ? "ft-pill-sage" : "ft-pill-neutral"}`,
			attr: { title: isGoalMet ? "Минимальная цель тренировок выполнена" : "Выполнено тренировок из минимальной цели" }
		});

		const fields = [
			{ key: "weight", label: "Вес (кг)" },
			{ key: "chest", label: "Обхват груди (см)" },
			{ key: "waist", label: "Обхват талии (см)" },
			{ key: "hips", label: "Обхват бедер (см)" }
		];

		const fieldsList = card.createDiv({ cls: "ft-fields-grid" });

		fields.forEach((f) => {
			const row = fieldsList.createDiv({ cls: "ft-field-row" });
			const labelWrap = row.createDiv({ cls: "ft-field-label-wrap" });
			labelWrap.createSpan({ text: f.label, cls: "ft-field-label" });

			const val = mData[f.key];
			const input = row.createEl("input", {
				type: "number",
				placeholder: "—",
				value: val !== null && val !== undefined ? String(val) : "",
				cls: "ft-num-input"
			});
			input.step = "0.1";

			input.addEventListener("change", async () => {
				const raw = input.value.trim();
				data.months[i][f.key] = raw === "" ? null : parseFloat(raw.replace(",", "."));
				await onSave(data);
			});
		});

		const workoutBox = card.createDiv({ cls: "ft-workout-box" });

		const workoutSummary = workoutBox.createDiv({ cls: "ft-workout-summary" });
		workoutSummary.createSpan({
			text: `${mData.workouts || 0} трен.`,
			cls: "ft-workout-count"
		});
		workoutSummary.createSpan({
			text: formatDuration(mData.minutes),
			cls: "ft-workout-time"
		});
	}

	attachInteractiveTooltip(chartWrap, svg, points, xStep, pad) {
		const tooltip = chartWrap.createDiv({ cls: "ft-chart-tooltip" });

		const showForMonth = (monthIdx, clientX, clientY) => {
			const p = points[monthIdx];
			if (!p || !p.rows.length) {
				tooltip.removeClass("is-visible");
				return;
			}

			tooltip.empty();
			tooltip.createDiv({ text: p.title, cls: "ft-tt-title" });

			p.rows.forEach((r) => {
				const row = tooltip.createDiv({ cls: "ft-tt-row" });
				const dot = row.createSpan({ cls: `ft-tt-dot ${r.dotCls}` });
				if (r.dashed) dot.addClass("is-dashed");
				row.createSpan({ text: r.label, cls: "ft-tt-label" });
				row.createSpan({ text: r.value, cls: "ft-tt-val" });
			});

			tooltip.addClass("is-visible");

			const wrapRect = chartWrap.getBoundingClientRect();
			const ttRect = tooltip.getBoundingClientRect();
			let left = clientX - wrapRect.left + 12;
			let top = clientY - wrapRect.top - ttRect.height - 10;

			if (left + ttRect.width > wrapRect.width - 6) {
				left = clientX - wrapRect.left - ttRect.width - 12;
			}
			if (left < 6) left = 6;
			if (top < 6) {
				top = clientY - wrapRect.top + 14;
			}

			tooltip.style.left = `${left}px`;
			tooltip.style.top = `${top}px`;
		};

		const hideTooltip = () => {
			tooltip.removeClass("is-visible");
		};

		for (let i = 0; i < 12; i++) {
			const hitRect = document.createElementNS(SVG_NS, "rect");
			hitRect.setAttribute("x", pad.left + xStep * i);
			hitRect.setAttribute("y", pad.top - 8);
			hitRect.setAttribute("width", xStep);
			hitRect.setAttribute("height", 260 - pad.top - pad.bottom + 16);
			hitRect.setAttribute("fill", "transparent");
			hitRect.style.cursor = "pointer";

			hitRect.addEventListener("mousemove", (e) => showForMonth(i, e.clientX, e.clientY));
			hitRect.addEventListener("mouseenter", (e) => showForMonth(i, e.clientX, e.clientY));
			hitRect.addEventListener("mouseleave", hideTooltip);
			hitRect.addEventListener("click", (e) => showForMonth(i, e.clientX, e.clientY));
			svg.appendChild(hitRect);
		}

		chartWrap.addEventListener("mouseleave", hideTooltip);
	}

	renderBodyChart(parent, data) {
		const legend = parent.createDiv({ cls: "ft-legend ft-legend-top" });
		[
			{ label: "Вес", cls: "ft-swatch-weight" },
			{ label: "Обхват груди", cls: "ft-swatch-chest" },
			{ label: "Обхват талии", cls: "ft-swatch-waist" },
			{ label: "Обхват бедер", cls: "ft-swatch-hips" }
		].forEach((item) => {
			const el = legend.createDiv({ cls: "ft-legend-item" });
			el.createSpan({ cls: `ft-legend-swatch ${item.cls}` });
			el.createSpan({ text: item.label });
		});

		const chartWrap = parent.createDiv({ cls: "ft-chart-wrap" });

		const W = 860;
		const H = 260;
		const pad = { top: 28, right: 48, bottom: 36, left: 48 };
		const plotW = W - pad.left - pad.right;
		const plotH = H - pad.top - pad.bottom;

		const weights = [];
		const chests = [];
		const waists = [];
		const hips = [];

		for (let i = 0; i < 12; i++) {
			const m = data.months[i];
			weights.push(m.weight !== null ? Number(m.weight) : null);
			chests.push(m.chest !== null ? Number(m.chest) : null);
			waists.push(m.waist !== null ? Number(m.waist) : null);
			hips.push(m.hips !== null ? Number(m.hips) : null);
		}

		const validWeights = weights.filter((v) => v !== null);
		const validCirc = [...chests, ...waists, ...hips].filter((v) => v !== null);

		const wMin = validWeights.length ? Math.floor(Math.min(...validWeights) - 3) : 45;
		const wMax = validWeights.length ? Math.ceil(Math.max(...validWeights) + 3) : 85;

		const cMin = validCirc.length ? Math.floor(Math.min(...validCirc) - 4) : 55;
		const cMax = validCirc.length ? Math.ceil(Math.max(...validCirc) + 4) : 115;

		const xStep = plotW / 12;
		const getX = (i) => pad.left + xStep * i + xStep / 2;
		const getWeightY = (v) => pad.top + plotH - ((v - wMin) / Math.max(1, wMax - wMin)) * plotH;
		const getCircY = (v) => pad.top + plotH - ((v - cMin) / Math.max(1, cMax - cMin)) * plotH;

		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
		svg.classList.add("ft-svg-chart");
		for (let g = 0; g <= 4; g++) {
			const y = pad.top + (plotH / 4) * g;
			const line = document.createElementNS(SVG_NS, "line");
			line.setAttribute("x1", pad.left);
			line.setAttribute("x2", W - pad.right);
			line.setAttribute("y1", y);
			line.setAttribute("y2", y);
			line.classList.add("ft-grid-line");
			svg.appendChild(line);

			const cVal = Math.round(cMax - ((cMax - cMin) / 4) * g);
			const leftTxt = document.createElementNS(SVG_NS, "text");
			leftTxt.setAttribute("x", pad.left - 10);
			leftTxt.setAttribute("y", y + 4);
			leftTxt.setAttribute("text-anchor", "end");
			leftTxt.classList.add("ft-axis-text");
			leftTxt.textContent = `${cVal}`;
			svg.appendChild(leftTxt);

			const wVal = Math.round(wMax - ((wMax - wMin) / 4) * g);
			const rightTxt = document.createElementNS(SVG_NS, "text");
			rightTxt.setAttribute("x", W - pad.right + 10);
			rightTxt.setAttribute("y", y + 4);
			rightTxt.setAttribute("text-anchor", "start");
			rightTxt.classList.add("ft-axis-text");
			rightTxt.textContent = `${wVal}`;
			svg.appendChild(rightTxt);
		}

		const leftTitle = document.createElementNS(SVG_NS, "text");
		leftTitle.setAttribute("x", pad.left);
		leftTitle.setAttribute("y", 14);
		leftTitle.classList.add("ft-axis-caption");
		leftTitle.textContent = "Обхваты (см)";
		svg.appendChild(leftTitle);

		const rightTitle = document.createElementNS(SVG_NS, "text");
		rightTitle.setAttribute("x", W - pad.right);
		rightTitle.setAttribute("y", 14);
		rightTitle.setAttribute("text-anchor", "end");
		rightTitle.classList.add("ft-axis-caption");
		rightTitle.textContent = "Вес (кг)";
		svg.appendChild(rightTitle);

		const barWidth = Math.min(28, xStep * 0.48);
		weights.forEach((v, i) => {
			if (v !== null) {
				const x = getX(i) - barWidth / 2;
				const y = getWeightY(v);
				const h = Math.max(4, pad.top + plotH - y);

				const rect = document.createElementNS(SVG_NS, "rect");
				rect.setAttribute("x", x);
				rect.setAttribute("y", y);
				rect.setAttribute("width", barWidth);
				rect.setAttribute("height", h);
				rect.setAttribute("rx", "4");
				rect.classList.add("ft-bar-weight");
				svg.appendChild(rect);
			}

			const mTxt = document.createElementNS(SVG_NS, "text");
			mTxt.setAttribute("x", getX(i));
			mTxt.setAttribute("y", H - 10);
			mTxt.setAttribute("text-anchor", "middle");
			mTxt.classList.add("ft-axis-text");
			mTxt.textContent = MONTHS_SHORT[i];
			svg.appendChild(mTxt);
		});

		const series = [
			{ data: chests, cls: "ft-line-chest", dotCls: "ft-dot-chest" },
			{ data: waists, cls: "ft-line-waist", dotCls: "ft-dot-waist" },
			{ data: hips, cls: "ft-line-hips", dotCls: "ft-dot-hips" }
		];

		series.forEach((s) => {
			const pts = [];
			s.data.forEach((v, i) => {
				if (v !== null) {
					pts.push({ x: getX(i), y: getCircY(v) });
				}
			});

			if (pts.length > 1) {
				const pathData = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
				const path = document.createElementNS(SVG_NS, "path");
				path.setAttribute("d", pathData);
				path.classList.add("ft-chart-line", s.cls);
				svg.appendChild(path);
			}

			pts.forEach((p) => {
				const circle = document.createElementNS(SVG_NS, "circle");
				circle.setAttribute("cx", p.x);
				circle.setAttribute("cy", p.y);
				circle.setAttribute("r", "4.5");
				circle.classList.add("ft-chart-dot", s.dotCls);
				svg.appendChild(circle);
			});
		});

		chartWrap.appendChild(svg);

		const tooltipData = MONTHS.map((mName, i) => {
			const rows = [];
			if (weights[i] !== null) rows.push({ dotCls: "ft-dot-weight", label: "Вес", value: `${weights[i]} кг` });
			if (chests[i] !== null) rows.push({ dotCls: "ft-dot-chest", label: "Обхват груди", value: `${chests[i]} см` });
			if (waists[i] !== null) rows.push({ dotCls: "ft-dot-waist", label: "Обхват талии", value: `${waists[i]} см` });
			if (hips[i] !== null) rows.push({ dotCls: "ft-dot-hips", label: "Обхват бедер", value: `${hips[i]} см` });
			return { title: mName, rows };
		});

		this.attachInteractiveTooltip(chartWrap, svg, tooltipData, xStep, pad);
	}

	renderActivityChart(parent, data) {
		const minGoal = Number(this.settings.minWorkoutsPerMonth) || 12;

		const legend = parent.createDiv({ cls: "ft-legend ft-legend-top" });
		[
			{ label: "Количество тренировок", cls: "ft-swatch-workouts" },
			{ label: "Время тренировок (часы)", cls: "ft-swatch-hours" }
		].forEach((item) => {
			const el = legend.createDiv({ cls: "ft-legend-item" });
			el.createSpan({ cls: `ft-legend-swatch ${item.cls}` });
			el.createSpan({ text: item.label });
		});

		const chartWrap = parent.createDiv({ cls: "ft-chart-wrap" });

		const W = 860;
		const H = 260;
		const pad = { top: 28, right: 48, bottom: 36, left: 48 };
		const plotW = W - pad.left - pad.right;
		const plotH = H - pad.top - pad.bottom;

		const counts = [];
		const hoursArr = [];
		for (let i = 0; i < 12; i++) {
			counts.push(Number(data.months[i].workouts) || 0);
			const mins = Number(data.months[i].minutes) || 0;
			hoursArr.push(Math.round((mins / 60) * 10) / 10);
		}

		const maxCount = Math.max(minGoal + 4, ...counts, 8);
		const maxHours = Math.max(Math.ceil(Math.max(...hoursArr) + 2), 6);

		const xStep = plotW / 12;
		const getX = (i) => pad.left + xStep * i + xStep / 2;
		const getCountY = (v) => pad.top + plotH - (v / maxCount) * plotH;
		const getHoursY = (v) => pad.top + plotH - (v / maxHours) * plotH;

		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
		svg.classList.add("ft-svg-chart");

		for (let g = 0; g <= 4; g++) {
			const y = pad.top + (plotH / 4) * g;
			const line = document.createElementNS(SVG_NS, "line");
			line.setAttribute("x1", pad.left);
			line.setAttribute("x2", W - pad.right);
			line.setAttribute("y1", y);
			line.setAttribute("y2", y);
			line.classList.add("ft-grid-line");
			svg.appendChild(line);

			const cVal = Math.round(maxCount - (maxCount / 4) * g);
			const leftTxt = document.createElementNS(SVG_NS, "text");
			leftTxt.setAttribute("x", pad.left - 10);
			leftTxt.setAttribute("y", y + 4);
			leftTxt.setAttribute("text-anchor", "end");
			leftTxt.classList.add("ft-axis-text");
			leftTxt.textContent = `${cVal}`;
			svg.appendChild(leftTxt);

			const hVal = Math.round((maxHours - (maxHours / 4) * g) * 10) / 10;
			const rightTxt = document.createElementNS(SVG_NS, "text");
			rightTxt.setAttribute("x", W - pad.right + 10);
			rightTxt.setAttribute("y", y + 4);
			rightTxt.setAttribute("text-anchor", "start");
			rightTxt.classList.add("ft-axis-text");
			rightTxt.textContent = `${hVal}`;
			svg.appendChild(rightTxt);
		}

		const leftTitle = document.createElementNS(SVG_NS, "text");
		leftTitle.setAttribute("x", pad.left);
		leftTitle.setAttribute("y", 14);
		leftTitle.classList.add("ft-axis-caption");
		leftTitle.textContent = "Тренировки (шт.)";
		svg.appendChild(leftTitle);

		const rightTitle = document.createElementNS(SVG_NS, "text");
		rightTitle.setAttribute("x", W - pad.right);
		rightTitle.setAttribute("y", 14);
		rightTitle.setAttribute("text-anchor", "end");
		rightTitle.classList.add("ft-axis-caption");
		rightTitle.textContent = "Длительность (ч)";
		svg.appendChild(rightTitle);

		const goalY = getCountY(minGoal);
		const goalLine = document.createElementNS(SVG_NS, "line");
		goalLine.setAttribute("x1", pad.left);
		goalLine.setAttribute("x2", W - pad.right);
		goalLine.setAttribute("y1", goalY);
		goalLine.setAttribute("y2", goalY);
		goalLine.classList.add("ft-goal-dashed-line");
		svg.appendChild(goalLine);

		const goalLabel = document.createElementNS(SVG_NS, "text");
		goalLabel.setAttribute("x", pad.left + 8);
		goalLabel.setAttribute("y", goalY - 6);
		goalLabel.classList.add("ft-goal-line-label");
		goalLabel.textContent = `min ${minGoal} workout`;
		svg.appendChild(goalLabel);

		for (let i = 0; i < 12; i++) {
			const mTxt = document.createElementNS(SVG_NS, "text");
			mTxt.setAttribute("x", getX(i));
			mTxt.setAttribute("y", H - 10);
			mTxt.setAttribute("text-anchor", "middle");
			mTxt.classList.add("ft-axis-text");
			mTxt.textContent = MONTHS_SHORT[i];
			svg.appendChild(mTxt);
		}

		const hourPts = hoursArr.map((h, i) => ({
			x: getX(i),
			y: getHoursY(h)
		}));

		const hourPathData = hourPts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
		const hourPath = document.createElementNS(SVG_NS, "path");
		hourPath.setAttribute("d", hourPathData);
		hourPath.classList.add("ft-chart-line", "ft-line-hours");
		svg.appendChild(hourPath);

		hourPts.forEach((p) => {
			const circle = document.createElementNS(SVG_NS, "circle");
			circle.setAttribute("cx", p.x);
			circle.setAttribute("cy", p.y);
			circle.setAttribute("r", "4.5");
			circle.classList.add("ft-chart-dot", "ft-dot-hours");
			svg.appendChild(circle);
		});

		const countPts = counts.map((c, i) => ({
			x: getX(i),
			y: getCountY(c)
		}));

		const countPathData = countPts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
		const countPath = document.createElementNS(SVG_NS, "path");
		countPath.setAttribute("d", countPathData);
		countPath.classList.add("ft-chart-line", "ft-line-workouts");
		svg.appendChild(countPath);

		countPts.forEach((p) => {
			const circle = document.createElementNS(SVG_NS, "circle");
			circle.setAttribute("cx", p.x);
			circle.setAttribute("cy", p.y);
			circle.setAttribute("r", "4.8");
			circle.classList.add("ft-chart-dot", "ft-dot-workouts");
			svg.appendChild(circle);
		});

		chartWrap.appendChild(svg);

		const tooltipData = MONTHS.map((mName, i) => {
			const mins = data.months[i].minutes || 0;
			return {
				title: mName,
				rows: [
					{ dotCls: "ft-dot-workouts", label: "Тренировок", value: `${counts[i]} шт.` },
					{ dotCls: "ft-dot-hours", label: "Длительность", value: `${formatDuration(mins)} (${hoursArr[i]} ч)` }
				]
			};
		});

		this.attachInteractiveTooltip(chartWrap, svg, tooltipData, xStep, pad);
	}
}

class FitnessTrackerSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "Настройки Fitness Tracker" });

		new Setting(containerEl)
			.setName("Ссылка на FitStars")
			.setDesc("URL, который откроется при нажатии на кнопку в шапке трекера")
			.addText((text) =>
				text
					.setPlaceholder("https://fitstars.ru")
					.setValue(this.plugin.settings.fitstarsUrl)
					.onChange(async (value) => {
						this.plugin.settings.fitstarsUrl = value.trim() || "https://fitstars.ru";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Минимальная цель тренировок в месяц")
			.setDesc("Отображается пунктирной линией на графике активности")
			.addText((text) =>
				text
					.setPlaceholder("12")
					.setValue(String(this.plugin.settings.minWorkoutsPerMonth))
					.onChange(async (value) => {
						const num = parseInt(value, 10);
						this.plugin.settings.minWorkoutsPerMonth = isNaN(num) ? 12 : num;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Длительность тренировки по умолчанию (минут)")
			.setDesc("Подставляется в окно при нажатии «+ Тренировка»")
			.addText((text) =>
				text
					.setPlaceholder("45")
					.setValue(String(this.plugin.settings.defaultWorkoutMinutes))
					.onChange(async (value) => {
						const num = parseInt(value, 10);
						this.plugin.settings.defaultWorkoutMinutes = isNaN(num) ? 45 : num;
						await this.plugin.saveSettings();
					})
			);

		containerEl.createEl("h3", { text: "Целевые параметры тела" });

		new Setting(containerEl)
			.setName("Целевой вес (кг)")
			.addText((text) =>
				text
					.setPlaceholder("58")
					.setValue(String(this.plugin.settings.targetWeight ?? ""))
					.onChange(async (value) => {
						const v = value.trim();
						this.plugin.settings.targetWeight = v === "" ? null : parseFloat(v.replace(",", "."));
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Целевой обхват груди (см)")
			.addText((text) =>
				text
					.setPlaceholder("88")
					.setValue(String(this.plugin.settings.targetChest ?? ""))
					.onChange(async (value) => {
						const v = value.trim();
						this.plugin.settings.targetChest = v === "" ? null : parseFloat(v.replace(",", "."));
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Целевой обхват талии (см)")
			.addText((text) =>
				text
					.setPlaceholder("64")
					.setValue(String(this.plugin.settings.targetWaist ?? ""))
					.onChange(async (value) => {
						const v = value.trim();
						this.plugin.settings.targetWaist = v === "" ? null : parseFloat(v.replace(",", "."));
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Целевой обхват бедер (см)")
			.addText((text) =>
				text
					.setPlaceholder("92")
					.setValue(String(this.plugin.settings.targetHips ?? ""))
					.onChange(async (value) => {
						const v = value.trim();
						this.plugin.settings.targetHips = v === "" ? null : parseFloat(v.replace(",", "."));
						await this.plugin.saveSettings();
					})
			);
	}
}

module.exports = FitnessTrackerPlugin;
