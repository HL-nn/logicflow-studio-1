import { describe, expect, it } from 'vitest';
import { simulateCircuit } from '../simulator';
import { getNodeGeometry } from '../catalog';
import {
  collapseExpandedGroup,
  replaceNodeWithExpandedGroup,
  seedPinsForExpandedGroup,
} from '../expand';
import { getInternalScheme } from '../../library/internalSchemes';
import { buildSchemeSvg } from '../../export/schemeSvg';
import { substituteFields } from '../../export/print/renderTemplate';
import { loadExportPrefs } from '../../export/print/templateStore';
import { parseImportedProjectJson } from '../../services/storage';
import { CircuitGraph, ICDefinition } from '../../types/circuit';

let seq = 0;
const idFactory = (prefix: string) => `${prefix}_${++seq}`;

describe('Регрессионные тесты исправленных багов', () => {
  it('expand/collapse сохраняет самозамкнутую петлю обратной связи (D_FF.nq -> D_FF.d)', () => {
    const scheme = getInternalScheme('D_FF')!;
    const graph: CircuitGraph = {
      nodes: [
        { id: 'dff1', type: 'D_FF', x: 200, y: 100, properties: { label: 'T' }, state: {} },
      ],
      wires: [
        { id: 'w_fb', fromNodeId: 'dff1', fromPinId: 'nq', toNodeId: 'dff1', toPinId: 'd' },
      ],
    };

    const expanded = replaceNodeWithExpandedGroup(graph, graph.nodes[0], scheme, idFactory);
    const fbWire = expanded.wires.find((w) => w.id === 'w_fb');
    expect(fbWire).toBeDefined();
    expect(fbWire!.fromNodeId).not.toBe('dff1');
    expect(fbWire!.toNodeId).not.toBe('dff1');

    const anyGate = expanded.nodes.find((n) => n.expandGroup)!;
    const collapsed = collapseExpandedGroup(expanded, anyGate.id);
    expect(collapsed).not.toBeNull();
    expect(collapsed!.wires).toHaveLength(1);
    expect(collapsed!.wires[0]).toMatchObject({
      fromNodeId: 'dff1',
      fromPinId: 'nq',
      toNodeId: 'dff1',
      toPinId: 'd',
    });
  });

  it('D_FF_SCHEME не имеет конфликта двойного драйвера на s_s.in2', () => {
    const scheme = getInternalScheme('D_FF')!;
    const drivenByInput = scheme.inputs.some((i) => i.nodeId === 's_s' && i.pin === 'in2');
    const drivenByWire = scheme.wires.some((w) => w.to === 's_s' && w.toPin === 'in2');
    expect(drivenByWire).toBe(true);
    expect(drivenByInput).toBe(false);
  });

  it('seedPinsForExpandedGroup с originNodeId не перезаписывает другие развёрнутые группы', () => {
    const scheme = getInternalScheme('D_FF')!;
    const base: CircuitGraph = {
      nodes: [
        { id: 'dff_a', type: 'D_FF', x: 0, y: 0, properties: {}, state: {} },
        { id: 'dff_b', type: 'D_FF', x: 400, y: 0, properties: {}, state: {} },
      ],
      wires: [],
    };
    const afterA = replaceNodeWithExpandedGroup(base, base.nodes[0], scheme, idFactory);
    const afterBoth = replaceNodeWithExpandedGroup(
      afterA,
      afterA.nodes.find((n) => n.id === 'dff_b')!,
      scheme,
      idFactory
    );

    const seedsB = seedPinsForExpandedGroup(
      afterBoth,
      scheme,
      { q: false, nq: true, clk: false, d: false, rst: false },
      'dff_b'
    );
    const groupANodeIds = new Set(
      afterBoth.nodes.filter((n) => n.expandGroup?.origin.id === 'dff_a').map((n) => n.id)
    );
    for (const id of Object.keys(seedsB)) {
      expect(groupANodeIds.has(id)).toBe(false);
    }
  });

  it('осцилляции внутри CUSTOM_IC пробрасываются во внешнюю симуляцию', () => {
    const oscIc: ICDefinition = {
      id: 'ic_osc',
      name: 'RingOsc',
      shortName: 'OSC',
      color: '#0ea5e9',
      createdAt: '2026-01-01T00:00:00.000Z',
      inputs: [{ pinId: 'in_0', label: 'EN', sourceNodeId: 'sw1' }],
      outputs: [{ pinId: 'out_0', label: 'Y', sourceNodeId: 'led1', sourcePinId: 'in' }],
      graph: {
        nodes: [
          { id: 'sw1', type: 'SWITCH', x: 0, y: 0, properties: {}, state: { value: false } },
          { id: 'not1', type: 'NOT', x: 100, y: 0, properties: {}, state: {} },
          { id: 'led1', type: 'LED', x: 200, y: 0, properties: {}, state: {} },
        ],
        wires: [
          { id: 'w1', fromNodeId: 'not1', fromPinId: 'out', toNodeId: 'not1', toPinId: 'in0' },
          { id: 'w2', fromNodeId: 'not1', fromPinId: 'out', toNodeId: 'led1', toPinId: 'in' },
        ],
      },
    };
    const graph: CircuitGraph = {
      nodes: [
        { id: 'ic1', type: 'CUSTOM_IC', icId: 'ic_osc', x: 100, y: 100, properties: {}, state: {} },
      ],
      wires: [],
    };
    const res = simulateCircuit(graph, { ic_osc: oscIc });
    expect(res.oscillating).toBe(true);
  });

  it('isColdStart пробрасывается в CUSTOM_IC: D_FF внутри IC не ловит ложный фронт при старте', () => {
    const dffIc: ICDefinition = {
      id: 'ic_dff',
      name: 'WrappedDFF',
      shortName: 'WDFF',
      color: '#0ea5e9',
      createdAt: '2026-01-01T00:00:00.000Z',
      inputs: [{ pinId: 'in_0', label: 'CLK', sourceNodeId: 'sw_clk' }],
      outputs: [{ pinId: 'out_0', label: 'Q', sourceNodeId: 'led_q', sourcePinId: 'in' }],
      graph: {
        nodes: [
          { id: 'sw_clk', type: 'SWITCH', x: 0, y: 0, properties: {}, state: { value: false } },
          { id: 'c1', type: 'CONST_1', x: 0, y: 80, properties: {}, state: {} },
          { id: 'dff', type: 'D_FF', x: 120, y: 0, properties: {}, state: { value: false, prevClk: false } },
          { id: 'led_q', type: 'LED', x: 240, y: 0, properties: {}, state: {} },
        ],
        wires: [
          { id: 'w1', fromNodeId: 'c1', fromPinId: 'out', toNodeId: 'dff', toPinId: 'd' },
          { id: 'w2', fromNodeId: 'sw_clk', fromPinId: 'out', toNodeId: 'dff', toPinId: 'clk' },
          { id: 'w3', fromNodeId: 'dff', fromPinId: 'q', toNodeId: 'led_q', toPinId: 'in' },
        ],
      },
    };
    const graph: CircuitGraph = {
      nodes: [
        { id: 'sw', type: 'SWITCH', x: 0, y: 0, properties: {}, state: { value: false } },
        { id: 'inv', type: 'NOT', x: 100, y: 0, properties: {}, state: {} },
        { id: 'ic1', type: 'CUSTOM_IC', icId: 'ic_dff', x: 220, y: 0, properties: {}, state: {} },
      ],
      wires: [
        { id: 'w1', fromNodeId: 'sw', fromPinId: 'out', toNodeId: 'inv', toPinId: 'in0' },
        { id: 'w2', fromNodeId: 'inv', fromPinId: 'out', toNodeId: 'ic1', toPinId: 'in_0' },
      ],
    };
    const res = simulateCircuit(graph, { ic_dff: dffIc });
    expect(res.pinValues['ic1']?.['out_0']).toBe(false);
  });

  it('icId из Object.prototype (toString/constructor) не роняет геометрию и симуляцию', () => {
    const node = {
      id: 'bad_ic',
      type: 'CUSTOM_IC' as const,
      icId: 'toString',
      x: 0,
      y: 0,
      properties: {},
      state: {},
    };
    expect(() => getNodeGeometry(node, {})).not.toThrow();
    expect(() => simulateCircuit({ nodes: [node], wires: [] }, {})).not.toThrow();
  });

  it('экспорт SVG корректно рисует символы XOR (=1) и XNOR (=) и вырезает управляющие символы', () => {
    const graph: CircuitGraph = {
      nodes: [
        { id: 'n1', type: 'XOR', x: 100, y: 100, properties: { label: 'A\x00B' }, state: {} },
        { id: 'n2', type: 'XNOR', x: 260, y: 100, properties: {}, state: {} },
      ],
      wires: [],
    };
    const svg = buildSchemeSvg(graph, {}, { autoLayout: false });
    expect(svg).toContain('>=1</text>');
    expect(svg).toContain('>=</text>');
    expect(svg).not.toContain('>X1</text>');
    expect(svg).not.toContain('>X≥1</text>');
    expect(svg).not.toContain('\x00');
  });

  it('substituteFields не подставляет свойства Object.prototype', () => {
    expect(substituteFields('{{toString}} {{author}}', { author: 'Иванов' })).toBe(' Иванов');
  });

  it('parseImportedProjectJson очищает битые узлы без properties и null-элементы', () => {
    const raw = JSON.stringify({
      name: 'Test',
      graph: {
        nodes: [null, { id: 'n1', type: 'LABEL', x: 10, y: 20 }, { bad: true }],
        wires: [null, { id: 'w1', fromNodeId: 'a', fromPinId: 'out', toNodeId: 'b', toPinId: 'in' }],
      },
    });
    const proj = parseImportedProjectJson(raw);
    expect(proj.graph.nodes).toHaveLength(1);
    expect(proj.graph.nodes[0].properties).toEqual({});
    expect(proj.graph.wires).toHaveLength(1);
  });

  it('loadExportPrefs отклоняет dpi <= 0 и некорректные поля', () => {
    const mockStorage = {
      getItem: () => JSON.stringify({ dpi: 0, fields: { ok: 'yes', bad: { nested: 1 } } }),
      setItem: () => {},
    };
    const prefs = loadExportPrefs(mockStorage);
    expect(prefs.dpi).toBe(150);
    expect(prefs.fields).toEqual({ ok: 'yes' });
  });
});
