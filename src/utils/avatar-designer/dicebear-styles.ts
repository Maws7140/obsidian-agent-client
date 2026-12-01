/**
 * Curated DiceBear style registry for the avatar designer.
 *
 * DiceBear ships 31 styles. Bundling all of them adds roughly 1.9 MB to
 * `main.js`, so this registry imports a curated subset (about 0.5 MB) that
 * still covers robots, pixel art, illustrated faces, initials and abstract
 * marks. Styles are imported by name from `@dicebear/collection` so esbuild
 * tree-shakes everything that is not listed here.
 */

import type { Style, StyleSchema } from "@dicebear/core";
import {
	bigSmile,
	bottts,
	botttsNeutral,
	dylan,
	funEmoji,
	glass,
	icons,
	identicon,
	initials,
	loreleiNeutral,
	micah,
	miniavs,
	notionistsNeutral,
	personas,
	pixelArt,
	pixelArtNeutral,
	rings,
	shapes,
	thumbs,
	toonHead,
} from "@dicebear/collection";

/** A DiceBear style with its option type erased, as stored in the registry. */
export type AvatarStyle = Style<Record<string, unknown>>;

export interface AvatarStyleEntry {
	/** Stable id persisted in settings. */
	id: string;
	/** Display name shown in the style dropdown. */
	label: string;
	/** Short grouping hint shown next to the name. */
	group: "Characters" | "Robots" | "Pixel" | "Abstract" | "Text";
	style: AvatarStyle;
}

const asStyle = (style: unknown): AvatarStyle => style as AvatarStyle;

export const AVATAR_STYLES: AvatarStyleEntry[] = [
	{ id: "bottts", label: "Bottts", group: "Robots", style: asStyle(bottts) },
	{
		id: "bottts-neutral",
		label: "Bottts neutral",
		group: "Robots",
		style: asStyle(botttsNeutral),
	},
	{
		id: "pixel-art",
		label: "Pixel art",
		group: "Pixel",
		style: asStyle(pixelArt),
	},
	{
		id: "pixel-art-neutral",
		label: "Pixel art neutral",
		group: "Pixel",
		style: asStyle(pixelArtNeutral),
	},
	{
		id: "big-smile",
		label: "Big smile",
		group: "Characters",
		style: asStyle(bigSmile),
	},
	{ id: "dylan", label: "Dylan", group: "Characters", style: asStyle(dylan) },
	{
		id: "fun-emoji",
		label: "Fun emoji",
		group: "Characters",
		style: asStyle(funEmoji),
	},
	{
		id: "lorelei-neutral",
		label: "Lorelei neutral",
		group: "Characters",
		style: asStyle(loreleiNeutral),
	},
	{ id: "micah", label: "Micah", group: "Characters", style: asStyle(micah) },
	{
		id: "miniavs",
		label: "Miniavs",
		group: "Characters",
		style: asStyle(miniavs),
	},
	{
		id: "notionists-neutral",
		label: "Notionists neutral",
		group: "Characters",
		style: asStyle(notionistsNeutral),
	},
	{
		id: "personas",
		label: "Personas",
		group: "Characters",
		style: asStyle(personas),
	},
	{
		id: "thumbs",
		label: "Thumbs",
		group: "Characters",
		style: asStyle(thumbs),
	},
	{
		id: "toon-head",
		label: "Toon head",
		group: "Characters",
		style: asStyle(toonHead),
	},
	{ id: "icons", label: "Icons", group: "Abstract", style: asStyle(icons) },
	{
		id: "identicon",
		label: "Identicon",
		group: "Abstract",
		style: asStyle(identicon),
	},
	{ id: "rings", label: "Rings", group: "Abstract", style: asStyle(rings) },
	{
		id: "shapes",
		label: "Shapes",
		group: "Abstract",
		style: asStyle(shapes),
	},
	{ id: "glass", label: "Glass", group: "Abstract", style: asStyle(glass) },
	{
		id: "initials",
		label: "Initials",
		group: "Text",
		style: asStyle(initials),
	},
];

export const DEFAULT_AVATAR_STYLE_ID = "bottts";

export function getAvatarStyleEntry(styleId: string): AvatarStyleEntry {
	return (
		AVATAR_STYLES.find((entry) => entry.id === styleId) ??
		AVATAR_STYLES.find((entry) => entry.id === DEFAULT_AVATAR_STYLE_ID) ??
		AVATAR_STYLES[0]
	);
}

// ============================================================================
// Schema-driven controls
// ============================================================================

/**
 * A style option control derived from the style's own JSON schema.
 *
 * `enum` renders a dropdown, `color` a color picker with the style palette as
 * suggestions, and `number` a slider. An empty/undefined stored value always
 * means "let DiceBear pick from the seed", so a fresh design still looks
 * random.
 */
export type StyleControl =
	| { key: string; label: string; kind: "enum"; values: string[] }
	| { key: string; label: string; kind: "color"; palette: string[] }
	| {
			key: string;
			label: string;
			kind: "number";
			min: number;
			max: number;
			step: number;
			fallback: number;
	  };

const HEX_COLOR_PATTERN = "[a-fA-F0-9]{6}";

/** Keys handled by the designer's own background controls. */
const RESERVED_KEYS = new Set([
	"backgroundColor",
	"backgroundType",
	"backgroundRotation",
	"seed",
	"flip",
	"rotate",
	"scale",
	"radius",
	"size",
	"translateX",
	"translateY",
	"clip",
	"randomizeIds",
]);

function humanizeKey(key: string): string {
	const spaced = key
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/_/g, " ")
		.toLowerCase()
		.trim();
	return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

interface SchemaNode {
	type?: string | string[];
	items?: SchemaNode & { enum?: unknown[]; pattern?: string };
	enum?: unknown[];
	pattern?: string;
	minimum?: number;
	maximum?: number;
	default?: unknown;
}

function stringList(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * Build the list of per-style controls for a DiceBear style.
 *
 * Integer array options (offset and rotation ranges) are intentionally left
 * at their defaults: they describe random ranges rather than single values,
 * and exposing them would bury the useful controls.
 */
export function listStyleControls(
	schema: StyleSchema | undefined,
): StyleControl[] {
	const properties = (schema?.properties ?? {}) as Record<string, SchemaNode>;
	const controls: StyleControl[] = [];

	for (const [key, node] of Object.entries(properties)) {
		if (RESERVED_KEYS.has(key)) continue;
		if (!node || typeof node !== "object") continue;

		if (node.type === "array" && node.items) {
			const enumValues = stringList(node.items.enum);
			if (enumValues.length > 0) {
				controls.push({
					key,
					label: humanizeKey(key),
					kind: "enum",
					values: enumValues,
				});
				continue;
			}
			if (
				node.items.type === "string" &&
				typeof node.items.pattern === "string" &&
				node.items.pattern.includes(HEX_COLOR_PATTERN)
			) {
				controls.push({
					key,
					label: humanizeKey(key),
					kind: "color",
					palette: stringList(node.default),
				});
			}
			continue;
		}

		if (node.type === "integer" || node.type === "number") {
			const min = typeof node.minimum === "number" ? node.minimum : 0;
			const max = typeof node.maximum === "number" ? node.maximum : 100;
			const fallback =
				typeof node.default === "number" ? node.default : min;
			controls.push({
				key,
				label: humanizeKey(key),
				kind: "number",
				min,
				max,
				step: node.type === "integer" ? 1 : 0.1,
				fallback,
			});
		}
	}

	return controls.sort((a, b) => a.label.localeCompare(b.label));
}
