import type { DeliverySettings, ManufacturingRequirements } from './types';

import { logWarn, withTimeout } from './edaCompat';
import { normalizeSettings } from './settings';

export const STACKUP_KEY = 'delivery-ui-stackup';
export type StackupSettings = Pick<DeliverySettings, 'boardLayerCount' | 'outerCopperOz' | 'innerCopperOz' | 'boardThicknessMm'>;

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function layerId(value: unknown): unknown {
	if (typeof value === 'string' && value.startsWith('[')) {
		try {
			const key: unknown = JSON.parse(value);
			if (Array.isArray(key) && ['LAYER', 'LAYER_PHYS'].includes(key[0]))
				return key[1];
		}
		catch { /* Not an encoded layer key. */ }
	}
	return value;
}

/** Parse copper weights normalized to oz; parseStackupSource converts file units first. */
export function parseStackup(raw: unknown, count?: unknown): StackupSettings {
	const config = record(raw);
	const layers = (Array.isArray(config.list) ? config.list : []).map(record).filter((layer) => {
		const type = String(layer.layerType ?? layer.type ?? '').toUpperCase();
		const id = Number(layer.id ?? layer.layerId);
		const status = layer.status ?? layer.layerStatus;
		if (layer.use === false || layer.use === 0)
			return false;
		if (status !== undefined && (Number(status) & 1) === 0)
			return false;
		if (type === 'SUBSTRATE')
			return false;
		return String(layer.material).toUpperCase() === 'COPPER'
			|| ['TOP', 'BOTTOM', 'SIGNAL', 'PLANE'].includes(type)
			|| (layer.material === undefined && (id === 0 || id === 1 || id === 2 || (id >= 15 && id <= 44)));
	});
	const weights = (items: Record<string, unknown>[]): string => {
		const values = items.map(layer => String(layer.thickness ?? '').replace(/\s*oz$/i, '').trim());
		if (!values.length || values.some(v => !/^\d+(?:\.\d+)?$/.test(v) || Number(v) <= 0))
			return '';
		return new Set(values.map(Number)).size === 1 ? String(Number(values[0])) : values.map(v => String(Number(v))).join(', ');
	};
	// layerCount is the total physical stack (including dielectrics), not the copper count.
	const copperCount = Number(count) || layers.length;
	const top = layers.find(layer => String(layer.layerType ?? layer.type).toUpperCase() === 'TOP' || [0, 1].includes(Number(layer.id ?? layer.layerId)));
	const bottom = layers.find(layer => String(layer.layerType ?? layer.type).toUpperCase() === 'BOTTOM' || Number(layer.id ?? layer.layerId) === 2);
	const outer = top && bottom ? [top, bottom] : layers.length === copperCount ? [layers[0], layers[layers.length - 1]].filter(Boolean) : [];
	const inner = top && bottom ? layers.filter(layer => layer !== top && layer !== bottom) : layers.slice(1, -1);
	const settings = normalizeSettings({
		boardLayerCount: String(copperCount),
		outerCopperOz: weights(outer),
		innerCopperOz: copperCount > 2 && inner.length === copperCount - 2 ? weights(inner) : '',
	});
	return { boardLayerCount: settings.boardLayerCount, outerCopperOz: settings.outerCopperOz, innerCopperOz: settings.innerCopperOz, boardThicknessMm: '' };
}

/** Read only layer metadata from the current document; never export or log the PCB source. */
export function parseStackupSource(source: string, count?: unknown): StackupSettings {
	const definitions = new Map<string, Record<string, unknown>>();
	const physical = new Map<string, Record<string, unknown>>();
	let wrongDocument = false;
	let seenDocument = false;
	let acceptMetadata = true;
	const accept = (header: Record<string, unknown>, body: Record<string, unknown>): void => {
		const id = layerId(header.id);
		if (header.type === 'DOCHEAD') {
			if (seenDocument)
				acceptMetadata = false;
			else
				wrongDocument = body.docType !== 'PCB';
			seenDocument = true;
			return;
		}
		if (!acceptMetadata || wrongDocument)
			return;
		if (header.type === 'LAYER')
			definitions.set(String(id), { ...body, id });
		if (header.type === 'LAYER_PHYS')
			physical.set(String(id), body);
	};
	// v3 object records: {"type":"LAYER_PHYS","id":1}||{"material":"COPPER","thickness":1}|
	const records = /(\{[^{}]*"type"\s*:\s*"(?:DOCHEAD|LAYER|LAYER_PHYS)"[^{}]*\})\s*\|\|\s*(\{[^{}]*\})(?=\s*(?:\||$))/g;
	for (const match of source.matchAll(records)) {
		try {
			accept(record(JSON.parse(match[1])), record(JSON.parse(match[2])));
		}
		catch { /* Ignore malformed metadata records, never evaluate source as code. */ }
	}
	// Older clients use newline-delimited array records.
	for (const line of source.split(/\r?\n/)) {
		if (!/^\s*\[\s*"(?:DOCTYPE|DOCHEAD|LAYER|LAYER_PHYS)"/.test(line))
			continue;
		try {
			const row: unknown[] = JSON.parse(line);
			if (row[0] === 'LAYER')
				accept({ type: row[0], id: row[1] }, { layerType: row[2], status: row[4] });
			else if (row[0] === 'LAYER_PHYS')
				accept({ type: row[0], id: row[1] }, { material: row[2], thickness: row[3] });
			else if (['DOCTYPE', 'DOCHEAD'].includes(String(row[0])))
				accept({ type: 'DOCHEAD' }, { docType: row[1] });
		}
		catch { /* Non-metadata and malformed lines are ignored. */ }
	}
	if (wrongDocument)
		return parseStackup(undefined, count);
	const list = [...definitions.entries()].filter(([, layer]) => ['TOP', 'BOTTOM', 'SIGNAL', 'PLANE'].includes(String(layer.layerType).toUpperCase())).map(([id, layer]): Record<string, unknown> => {
		const properties = physical.get(id);
		// FileSource serializes physical thickness in mil, including copper (not oz).
		// 1 mil = 25.4 um; use the fabrication convention 1 oz = 35 um.
		const mil = Number(properties?.thickness);
		let oz: number | undefined;
		if (Number.isFinite(mil) && mil > 0) {
			const weight = mil * 25.4 / 35;
			const nominal = Math.round(weight * 4) / 4;
			// 3.2.149's two-layer defaults serialize as 1.379 / 1.378 mil.
			// Both represent nominal 1 oz; remove only this sub-0.001 oz conversion noise.
			oz = nominal > 0 && Math.abs(weight - nominal) <= 0.001 ? nominal : Math.round(weight * 1000) / 1000;
		}
		return { ...properties, ...layer, thickness: oz };
	});
	// The client's physical records carry zIndex; LAYER declaration order need not match stackup order.
	if (list.every(layer => Number.isFinite(Number(layer.zIndex))))
		list.sort((a, b) => Number(a.zIndex) - Number(b.zIndex));
	const result = parseStackup({ list }, count);
	// Match the client: total physical thickness includes copper, substrates and coatings.
	// Substrate LAYER.use may be false in 3.2.149 even when the physical substrate exists.
	let milTotal = 0;
	let hasSubstrate = false;
	let complete = true;
	for (const [id, layer] of definitions) {
		const type = String(layer.layerType).toUpperCase();
		const substrate = type === 'SUBSTRATE';
		if (!substrate && (layer.use === false || layer.use === 0 || (layer.status !== undefined && (Number(layer.status) & 1) === 0)))
			continue;
		const value = physical.get(id)?.thickness;
		const thickness = Number(value);
		const copper = ['TOP', 'BOTTOM', 'SIGNAL', 'PLANE'].includes(type);
		if ((substrate || copper) && (value === null || value === undefined || !Number.isFinite(thickness) || thickness <= 0))
			complete = false;
		if (substrate && thickness > 0)
			hasSubstrate = true;
		if (Number.isFinite(thickness) && thickness > 0)
			milTotal += thickness;
	}
	if (complete && hasSubstrate && result.outerCopperOz && (Number(result.boardLayerCount) <= 2 || result.innerCopperOz))
		result.boardThicknessMm = String(Math.round(milTotal * 0.0254 * 1000) / 1000);
	return result;
}

/** No saved values from another board are used when the current board cannot be read. */
export async function readBoardStackup(): Promise<StackupSettings> {
	const query = async (name: 'getTheNumberOfCopperLayers' | 'getCurrentPhysicalStackingConfiguration'): Promise<unknown> => {
		try {
			if (typeof eda.pcb_Layer?.[name] !== 'function')
				return undefined;
			return await withTimeout(Promise.resolve(eda.pcb_Layer[name]()), 2000, `pcb_Layer.${name}`);
		}
		catch (error) {
			logWarn(`Cannot read PCB stackup: ${String(error)}`);
			return undefined;
		}
	};
	const [count, config] = await Promise.all([query('getTheNumberOfCopperLayers'), query('getCurrentPhysicalStackingConfiguration')]);
	const parsed = parseStackup(config, count);
	if (parsed.boardThicknessMm && parsed.outerCopperOz && (Number(parsed.boardLayerCount) <= 2 || parsed.innerCopperOz))
		return parsed;
	try {
		if (typeof eda.sys_FileManager?.getDocumentSource === 'function') {
			const source = await withTimeout(Promise.resolve(eda.sys_FileManager.getDocumentSource()), 2000, 'sys_FileManager.getDocumentSource(stackup)');
			if (typeof source === 'string') {
				const fallback = parseStackupSource(source, parsed.boardLayerCount || count);
				parsed.boardLayerCount ||= fallback.boardLayerCount;
				parsed.outerCopperOz ||= fallback.outerCopperOz;
				parsed.innerCopperOz ||= fallback.innerCopperOz;
				parsed.boardThicknessMm ||= fallback.boardThicknessMm;
				if (parsed.outerCopperOz && (Number(parsed.boardLayerCount) <= 2 || parsed.innerCopperOz))
					return parsed;
			}
		}
	}
	catch (error) {
		logWarn(`Cannot read PCB layer physical properties: ${String(error)}`);
	}
	logWarn(`PCB copper thickness unavailable; stackup keys: ${Object.keys(record(config)).join(', ')}`);
	return parsed;
}

export function stackupRequirementLines(req: Pick<ManufacturingRequirements, 'boardLayerCount' | 'outerCopperOz' | 'innerCopperOz'>): string[] {
	const unknown = '未读取，请确认 / Unavailable, please confirm';
	const weight = (value: string): string => value ? `${value} oz` : unknown;
	return [
		`板层数 / Copper layers: ${req.boardLayerCount || unknown}`,
		`外层铜厚 / Outer copper: ${weight(req.outerCopperOz)}`,
		...(Number(req.boardLayerCount) > 2 || !req.boardLayerCount ? [`内层铜厚 / Inner copper: ${weight(req.innerCopperOz)}`] : []),
	];
}
