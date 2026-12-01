/**
 * Avatar designer modal.
 *
 * Combines three pieces:
 * - DiceBear (`@dicebear/core` + curated styles) generates the avatar as SVG,
 *   fully offline, from a seed plus per-style options read from each style's
 *   own JSON schema.
 * - Croppr.js provides the square crop stage on a rasterized copy.
 * - Obsidian's native `Modal` + `Setting` APIs host everything, so the
 *   designer looks and behaves like the rest of the settings tab.
 *
 * The result is saved either as a PNG inside the vault (default) or as an
 * inline data URL, and the chosen value is handed back to the caller through
 * `onSubmit`, which writes it into the agent's `avatarImage` setting.
 */

import {
	ButtonComponent,
	Modal,
	Notice,
	Setting,
	setIcon,
	type App,
} from "obsidian";
import Croppr from "croppr";

import type AgentClientPlugin from "../plugin";
import {
	AVATAR_STYLES,
	getAvatarStyleEntry,
	listStyleControls,
	type StyleControl,
} from "../utils/avatar-designer/dicebear-styles";
import {
	AVATAR_OUTPUT_SIZES,
	DEFAULT_AVATAR_RECIPE,
	normalizeAvatarRecipe,
	randomSeed,
	renderAvatarDataUri,
	renderAvatarSvg,
	toCssHex,
	normalizeHex,
	type AvatarRecipe,
} from "../utils/avatar-designer/recipe";
import {
	exportCroppedPng,
	formatBytes,
	rasterizeSvg,
} from "../utils/avatar-designer/raster";
import {
	DEFAULT_AVATAR_FOLDER,
	fileTimestamp,
	slugifyForFilename,
	writeAvatarPng,
} from "../utils/avatar-designer/save";

/** Size of the intermediate raster used for cropping and export. */
const RASTER_SIZE = 512;

/** Size of the live preview image. */
const PREVIEW_SIZE = 256;

export type AvatarDestination = "vault" | "inline";

export interface AvatarDesignerOptions {
	/** Key used to remember this target's last design (agent id, or a slug). */
	targetKey: string;
	/** Human-readable target name, used in the title and file name. */
	targetLabel: string;
	/** Called with the saved vault path or data URL. */
	onSubmit: (value: string) => Promise<void> | void;
}

export class AvatarDesignerModal extends Modal {
	private plugin: AgentClientPlugin;
	private options: AvatarDesignerOptions;
	private recipe: AvatarRecipe;
	private destination: AvatarDestination = "vault";
	private stage: "design" | "crop" = "design";
	private previewEl: HTMLImageElement | null = null;
	private previewCaptionEl: HTMLElement | null = null;
	private croppr: Croppr | null = null;
	private detachPointerBridge: (() => void) | null = null;
	private busy = false;

	constructor(
		app: App,
		plugin: AgentClientPlugin,
		options: AvatarDesignerOptions,
	) {
		super(app);
		this.plugin = plugin;
		this.options = options;
		this.recipe = this.loadRecipe();
	}

	// ────────────────────────────────────────────────────────────────────
	// Lifecycle
	// ────────────────────────────────────────────────────────────────────

	onOpen() {
		this.modalEl.addClass("agent-client-avatar-designer-modal");
		this.setTitle(`Design avatar: ${this.options.targetLabel}`);
		this.renderStage();
	}

	onClose() {
		this.destroyCroppr();
		this.contentEl.empty();
	}

	/**
	 * Croppr tracks a drag with listeners on the document its own bundle sees,
	 * which is the main window. Obsidian can show settings in a separate
	 * window, and there the crop surface lives in another document, so move
	 * and release events never reach Croppr and the crop box would not
	 * respond. When that happens, forward those two events across.
	 */
	private bridgePointerEvents(ownerDoc: Document) {
		if (ownerDoc === document) return;
		const forward = (event: MouseEvent) => {
			document.dispatchEvent(
				new MouseEvent(event.type, {
					bubbles: true,
					cancelable: true,
					clientX: event.clientX,
					clientY: event.clientY,
					button: event.button,
					buttons: event.buttons,
				}),
			);
		};
		ownerDoc.addEventListener("mousemove", forward, true);
		ownerDoc.addEventListener("mouseup", forward, true);
		this.detachPointerBridge = () => {
			ownerDoc.removeEventListener("mousemove", forward, true);
			ownerDoc.removeEventListener("mouseup", forward, true);
		};
	}

	private destroyCroppr() {
		this.detachPointerBridge?.();
		this.detachPointerBridge = null;
		if (!this.croppr) return;
		try {
			this.croppr.destroy();
		} catch {
			// Croppr throws if its DOM was already replaced; nothing to clean.
		}
		this.croppr = null;
	}

	private renderStage() {
		this.destroyCroppr();
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("agent-client-avatar-designer");
		if (this.stage === "design") {
			this.renderDesignStage(contentEl);
		} else {
			void this.renderCropStage(contentEl);
		}
	}

	// ────────────────────────────────────────────────────────────────────
	// Recipe persistence
	// ────────────────────────────────────────────────────────────────────

	private loadRecipe(): AvatarRecipe {
		const stored =
			this.plugin.settings.avatarDesigner?.recipes?.[
				this.options.targetKey
			];
		if (stored) return normalizeAvatarRecipe(stored);
		return {
			...DEFAULT_AVATAR_RECIPE,
			seed: slugifyForFilename(this.options.targetLabel),
		};
	}

	private async persistRecipe() {
		const designer = this.plugin.settings.avatarDesigner ?? {
			folder: DEFAULT_AVATAR_FOLDER,
			recipes: {},
		};
		this.plugin.settings.avatarDesigner = {
			...designer,
			recipes: {
				...designer.recipes,
				[this.options.targetKey]: this.recipe,
			},
		};
		await this.plugin.saveSettings();
	}

	private get avatarFolder(): string {
		const folder = this.plugin.settings.avatarDesigner?.folder?.trim();
		return folder && folder.length > 0 ? folder : DEFAULT_AVATAR_FOLDER;
	}

	// ────────────────────────────────────────────────────────────────────
	// Design stage
	// ────────────────────────────────────────────────────────────────────

	private renderDesignStage(contentEl: HTMLElement) {
		const layout = contentEl.createDiv({
			cls: "agent-client-avatar-designer-layout",
		});

		// Preview column
		const previewCol = layout.createDiv({
			cls: "agent-client-avatar-designer-preview",
		});
		const frame = previewCol.createDiv({
			cls: "agent-client-avatar-designer-frame",
		});
		this.previewEl = frame.createEl("img", {
			cls: "agent-client-avatar-designer-image",
			attr: { alt: "Avatar preview" },
		});
		this.previewCaptionEl = previewCol.createDiv({
			cls: "agent-client-avatar-designer-caption",
		});

		const previewActions = previewCol.createDiv({
			cls: "agent-client-avatar-designer-preview-actions",
		});
		iconButton(previewActions, "dices", "Randomize").onClick(() => {
			this.recipe.seed = randomSeed();
			this.renderStage();
		});
		iconButton(previewActions, "rotate-ccw", "Reset").onClick(() => {
			this.recipe = {
				...DEFAULT_AVATAR_RECIPE,
				seed: this.recipe.seed,
				styleId: this.recipe.styleId,
				styleOptions: {},
				crop: null,
			};
			this.renderStage();
		});

		// Controls column
		const controls = layout.createDiv({
			cls: "agent-client-avatar-designer-controls",
		});
		this.renderBaseControls(controls);
		this.renderStyleControls(controls);
		this.renderOutputControls(controls);

		// Footer
		const footer = contentEl.createDiv({
			cls: "agent-client-avatar-designer-footer",
		});
		new ButtonComponent(footer).setButtonText("Cancel").onClick(() => {
			this.close();
		});
		new ButtonComponent(footer)
			.setButtonText("Save without cropping")
			.onClick(() => {
				void this.saveAvatar(false);
			});
		new ButtonComponent(footer)
			.setButtonText("Crop")
			.setCta()
			.onClick(() => {
				this.stage = "crop";
				this.renderStage();
			});

		this.updatePreview();
	}

	private renderBaseControls(container: HTMLElement) {
		new Setting(container)
			.setName("Style")
			// eslint-disable-next-line obsidianmd/ui/sentence-case -- "DiceBear" is a product name
			.setDesc("DiceBear avatar style, bundled with the plugin.")
			.addDropdown((dropdown) => {
				for (const entry of AVATAR_STYLES) {
					dropdown.addOption(
						entry.id,
						`${entry.label} (${entry.group.toLowerCase()})`,
					);
				}
				dropdown.setValue(this.recipe.styleId).onChange((value) => {
					this.recipe.styleId = value;
					// Options are style-specific, so start them fresh.
					this.recipe.styleOptions = {};
					this.renderStage();
				});
			});

		new Setting(container)
			.setName("Seed")
			.setDesc("Same seed and options always produce the same avatar.")
			.addText((text) => {
				text.setPlaceholder("Agent name or anything")
					.setValue(this.recipe.seed)
					.onChange((value) => {
						this.recipe.seed = value;
						this.updatePreview();
					});
			})
			.addExtraButton((button) => {
				button
					.setIcon("dices")
					.setTooltip("Random seed")
					.onClick(() => {
						this.recipe.seed = randomSeed();
						this.renderStage();
					});
			});

		new Setting(container).setName("Background").addDropdown((dropdown) => {
			dropdown
				.addOption("none", "Transparent")
				.addOption("solid", "Solid color")
				.addOption("gradient", "Linear gradient")
				.setValue(this.recipe.backgroundMode)
				.onChange((value) => {
					this.recipe.backgroundMode =
						value as AvatarRecipe["backgroundMode"];
					this.renderStage();
				});
		});

		if (this.recipe.backgroundMode !== "none") {
			const isGradient = this.recipe.backgroundMode === "gradient";
			new Setting(container)
				.setName(isGradient ? "Gradient colors" : "Background color")
				.addColorPicker((picker) => {
					picker
						.setValue(
							toCssHex(
								this.recipe.backgroundColor,
								DEFAULT_AVATAR_RECIPE.backgroundColor,
							),
						)
						.onChange((value) => {
							this.recipe.backgroundColor = normalizeHex(
								value,
								DEFAULT_AVATAR_RECIPE.backgroundColor,
							);
							this.updatePreview();
						});
				})
				.then((setting) => {
					if (!isGradient) return;
					setting.addColorPicker((picker) => {
						picker
							.setValue(
								toCssHex(
									this.recipe.backgroundColorEnd,
									DEFAULT_AVATAR_RECIPE.backgroundColorEnd,
								),
							)
							.onChange((value) => {
								this.recipe.backgroundColorEnd = normalizeHex(
									value,
									DEFAULT_AVATAR_RECIPE.backgroundColorEnd,
								);
								this.updatePreview();
							});
					});
				});

			if (isGradient) {
				this.addSlider(
					container,
					"Gradient angle",
					this.recipe.backgroundRotation,
					{ min: 0, max: 360, step: 5 },
					(value) => {
						this.recipe.backgroundRotation = value;
					},
				);
			}
		}

		this.addSlider(
			container,
			"Corner radius",
			this.recipe.radius,
			{ min: 0, max: 50, step: 1 },
			(value) => {
				this.recipe.radius = value;
			},
			"50 is a full circle.",
		);
		this.addSlider(
			container,
			"Scale",
			this.recipe.scale,
			{ min: 50, max: 200, step: 5 },
			(value) => {
				this.recipe.scale = value;
			},
		);
		this.addSlider(
			container,
			"Rotation",
			this.recipe.rotate,
			{ min: 0, max: 360, step: 5 },
			(value) => {
				this.recipe.rotate = value;
			},
		);
		this.addSlider(
			container,
			"Offset x",
			this.recipe.translateX,
			{ min: -50, max: 50, step: 1 },
			(value) => {
				this.recipe.translateX = value;
			},
		);
		this.addSlider(
			container,
			"Offset y",
			this.recipe.translateY,
			{ min: -50, max: 50, step: 1 },
			(value) => {
				this.recipe.translateY = value;
			},
		);

		new Setting(container).setName("Mirror").addToggle((toggle) => {
			toggle.setValue(this.recipe.flip).onChange((value) => {
				this.recipe.flip = value;
				this.updatePreview();
			});
		});
	}

	private renderStyleControls(container: HTMLElement) {
		const entry = getAvatarStyleEntry(this.recipe.styleId);
		const controls = listStyleControls(entry.style.schema);
		if (controls.length === 0) return;

		const details = container.createEl("details", {
			cls: "agent-client-avatar-designer-details",
		});
		details.open = true;
		const summary = details.createEl("summary", {
			text: `${entry.label} options`,
		});
		summary.createSpan({
			cls: "agent-client-avatar-designer-count",
			text: ` ${controls.length}`,
		});

		const resetRow = details.createDiv({
			cls: "agent-client-avatar-designer-reset-row",
		});
		new ButtonComponent(resetRow)
			.setButtonText("All random")
			.setTooltip("Let the seed decide every option of this style")
			.onClick(() => {
				this.recipe.styleOptions = {};
				this.renderStage();
			});

		for (const control of controls) {
			this.renderStyleControl(details, control);
		}
	}

	private renderStyleControl(container: HTMLElement, control: StyleControl) {
		const current = this.recipe.styleOptions[control.key];

		if (control.kind === "enum") {
			new Setting(container)
				.setName(control.label)
				.addDropdown((dropdown) => {
					dropdown.addOption("", "Random");
					for (const value of control.values) {
						dropdown.addOption(value, value);
					}
					dropdown
						.setValue(typeof current === "string" ? current : "")
						.onChange((value) => {
							this.setStyleOption(control.key, value);
						});
				});
			return;
		}

		if (control.kind === "color") {
			const fallback = control.palette[0] ?? "ffffff";
			const setting = new Setting(container).setName(control.label);
			if (typeof current === "string" && current.length > 0) {
				setting.setDesc(`#${current}`);
			} else {
				setting.setDesc("Random from the style palette");
			}
			setting
				.addColorPicker((picker) => {
					picker
						.setValue(
							toCssHex(
								typeof current === "string"
									? current
									: fallback,
								fallback,
							),
						)
						.onChange((value) => {
							this.setStyleOption(
								control.key,
								normalizeHex(value, fallback),
								false,
							);
							setting.setDesc(
								`#${normalizeHex(value, fallback)}`,
							);
						});
				})
				.addExtraButton((button) => {
					button
						.setIcon("dices")
						.setTooltip("Random from the style palette")
						.onClick(() => {
							this.setStyleOption(control.key, "");
						});
				});
			return;
		}

		const value = typeof current === "number" ? current : control.fallback;
		this.addSlider(
			container,
			control.label,
			value,
			{ min: control.min, max: control.max, step: control.step },
			(next) => {
				this.recipe.styleOptions[control.key] = next;
			},
		);
	}

	private renderOutputControls(container: HTMLElement) {
		new Setting(container).setName("Output").setHeading();

		new Setting(container)
			.setName("Image size")
			.setDesc("Exported PNG size in pixels.")
			.addDropdown((dropdown) => {
				for (const size of AVATAR_OUTPUT_SIZES) {
					dropdown.addOption(String(size), `${size} x ${size}`);
				}
				dropdown
					.setValue(String(this.recipe.outputSize))
					.onChange((value) => {
						this.recipe.outputSize = Number(value);
					});
			});

		new Setting(container)
			.setName("Save as")
			.setDesc(
				`PNG files are written to "${this.avatarFolder}" in the vault. An embedded data URL keeps the image inside the plugin settings instead.`,
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("vault", "PNG file in the vault")
					.addOption("inline", "Embedded data URL")
					.setValue(this.destination)
					.onChange((value) => {
						this.destination = value as AvatarDestination;
					});
			});
	}

	/** Shared slider row with a live value readout. */
	private addSlider(
		container: HTMLElement,
		name: string,
		value: number,
		range: { min: number; max: number; step: number },
		apply: (value: number) => void,
		desc?: string,
	) {
		const setting = new Setting(container).setName(name);
		if (desc) setting.setDesc(desc);
		setting.addSlider((slider) => {
			slider
				.setLimits(range.min, range.max, range.step)
				.setValue(value)
				.setDynamicTooltip()
				.onChange((next) => {
					apply(next);
					this.updatePreview();
				});
		});
		return setting;
	}

	private setStyleOption(
		key: string,
		value: string | number,
		rerender = true,
	) {
		if (typeof value === "string" && value.length === 0) {
			delete this.recipe.styleOptions[key];
		} else {
			this.recipe.styleOptions[key] = value;
		}
		if (rerender) {
			this.renderStage();
		} else {
			this.updatePreview();
		}
	}

	private updatePreview() {
		if (!this.previewEl) return;
		try {
			this.previewEl.src = renderAvatarDataUri(this.recipe, PREVIEW_SIZE);
			this.previewEl.removeClass("is-error");
		} catch (error) {
			this.previewEl.addClass("is-error");
			console.error("[Agent Client] Avatar preview failed", error);
		}
		if (this.previewCaptionEl) {
			const entry = getAvatarStyleEntry(this.recipe.styleId);
			const seed = this.recipe.seed.trim();
			this.previewCaptionEl.setText(
				`${entry.label} · seed "${seed.length > 0 ? seed : "random"}"`,
			);
		}
	}

	// ────────────────────────────────────────────────────────────────────
	// Crop stage
	// ────────────────────────────────────────────────────────────────────

	private async renderCropStage(contentEl: HTMLElement) {
		const info = contentEl.createDiv({
			cls: "agent-client-avatar-designer-crop-info",
		});
		info.createSpan({
			text: "Drag the square to choose the part of the avatar to keep. The crop stays square so the avatar never stretches.",
		});

		const stageEl = contentEl.createDiv({
			cls: "agent-client-avatar-designer-crop-stage",
		});
		const loading = stageEl.createDiv({
			cls: "agent-client-avatar-designer-loading",
		});
		setIcon(loading.createSpan(), "loader");
		loading.createSpan({ text: " Rendering avatar..." });

		const footer = contentEl.createDiv({
			cls: "agent-client-avatar-designer-footer",
		});
		new ButtonComponent(footer).setButtonText("Back").onClick(() => {
			this.stage = "design";
			this.renderStage();
		});
		new ButtonComponent(footer).setButtonText("Reset crop").onClick(() => {
			this.recipe.crop = null;
			this.renderStage();
		});
		const saveButton = new ButtonComponent(footer)
			.setButtonText("Save avatar")
			.setCta()
			.onClick(() => {
				void this.saveAvatar(true);
			});
		saveButton.setDisabled(true);

		let source: HTMLCanvasElement;
		try {
			source = await rasterizeSvg(
				renderAvatarSvg(this.recipe, RASTER_SIZE),
				RASTER_SIZE,
			);
		} catch (error) {
			loading.setText(
				"Could not render this avatar for cropping. Go back and try other options.",
			);
			console.error("[Agent Client] Avatar rasterize failed", error);
			return;
		}

		if (this.stage !== "crop") return; // User navigated away while rendering.
		loading.remove();

		const image = stageEl.createEl("img", {
			cls: "agent-client-avatar-designer-crop-image",
			attr: { alt: "Avatar to crop" },
		});
		image.src = source.toDataURL("image/png");
		await image.decode().catch(() => undefined);

		const stored = this.recipe.crop;
		this.bridgePointerEvents(image.ownerDocument);
		this.croppr = new Croppr(image, {
			aspectRatio: 1,
			returnMode: "ratio",
			startSize: stored
				? [stored.width * 100, stored.height * 100, "%"]
				: [100, 100, "%"],
			onInitialize: (instance) => {
				saveButton.setDisabled(false);
				if (!stored) return;
				// Croppr replaces the source image with its own copy, so the
				// stored crop has to be converted using that element's size,
				// one frame later when layout has settled.
				window.requestAnimationFrame(() => {
					const cropImage =
						stageEl.querySelector<HTMLImageElement>(
							"img.croppr-image",
						);
					const rect = (cropImage ?? image).getBoundingClientRect();
					if (rect.width === 0) return;
					instance.moveTo(
						stored.x * rect.width,
						stored.y * rect.height,
					);
				});
			},
			onCropEnd: (value) => {
				this.recipe.crop = {
					x: value.x,
					y: value.y,
					width: value.width,
					height: value.height,
				};
			},
		});
	}

	// ────────────────────────────────────────────────────────────────────
	// Saving
	// ────────────────────────────────────────────────────────────────────

	private async saveAvatar(useCrop: boolean) {
		if (this.busy) return;
		this.busy = true;
		try {
			if (!useCrop) this.recipe.crop = null;
			const source = await rasterizeSvg(
				renderAvatarSvg(this.recipe, RASTER_SIZE),
				RASTER_SIZE,
			);
			const png = await exportCroppedPng(
				source,
				useCrop ? this.recipe.crop : null,
				this.recipe.outputSize,
			);

			let value: string;
			if (this.destination === "inline") {
				value = png.dataUrl;
			} else {
				const fileName = `${slugifyForFilename(
					this.options.targetLabel,
				)}-${this.recipe.styleId}-${fileTimestamp()}`;
				value = await writeAvatarPng(
					this.app,
					this.avatarFolder,
					fileName,
					png.bytes,
				);
			}

			await this.options.onSubmit(value);
			await this.persistRecipe();

			new Notice(
				this.destination === "inline"
					? `[Agent Client] Avatar embedded in settings (${formatBytes(png.size)})`
					: `[Agent Client] Avatar saved to ${value}`,
			);
			this.close();
		} catch (error) {
			const message =
				error instanceof Error ? error.message : String(error);
			new Notice(`[Agent Client] Could not save avatar: ${message}`);
			console.error("[Agent Client] Avatar save failed", error);
		} finally {
			this.busy = false;
		}
	}
}

/**
 * Button with an icon and a label.
 *
 * `ButtonComponent.setIcon()` empties the button, so a label set with
 * `setButtonText()` would be thrown away. Appending the text afterwards keeps
 * both.
 */
function iconButton(
	parent: HTMLElement,
	icon: string,
	label: string,
): ButtonComponent {
	const button = new ButtonComponent(parent).setIcon(icon).setTooltip(label);
	button.buttonEl.addClass("agent-client-design-button");
	button.buttonEl.createSpan({ text: label });
	return button;
}

/** Convenience opener used by the settings tab. */
export function openAvatarDesigner(
	plugin: AgentClientPlugin,
	options: AvatarDesignerOptions,
): void {
	new AvatarDesignerModal(plugin.app, plugin, options).open();
}
