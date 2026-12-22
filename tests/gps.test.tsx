// claude plugin test .
import { expect, mock, test } from 'claude-code/testing'

import { aLugar, faltan, faltanCorto, lineaDeEstado, miles, negrita, pasadoPeriodo } from '../hooks/register'

// La línea en llano, para comparar, comprobando de paso su forma: cada punto con un
// espacio normal a cada lado y nada más, todo porcentaje gastado en negrita y ninguna otra
// cifra; el % del periodo que ha pasado, al final del paréntesis, sin negrita.
const TIEMPO_PCT = /(\(|, )[0-9]{1,3}%\)/g
function plano(t: string | undefined): string | undefined {
  if (t === undefined) return t
  if (/\s·|·\s/.test(t.split(' · ').join(''))) return `PUNTO CON OTRO AIRE ${JSON.stringify(t)}`
  if (/[^ \S]|  /.test(t)) return `AIRE RARO ${JSON.stringify(t)}`
  let s = t
  if (/(\(|, )[\u{1d7ec}-\u{1d7f5}]+%\)/u.test(s)) return `PERIODO EN NEGRITA ${JSON.stringify(t)}`
  if (/[0-9]%/.test(s.replace(TIEMPO_PCT, ''))) return `PORCENTAJE SIN NEGRITA ${JSON.stringify(t)}`
  s = s.replace(/([\u{1d7ec}-\u{1d7f5}]+)%/gu, (_, ds: string) => ds.normalize('NFKC') + '%')
  if (/\p{N}/u.test(s.replace(/[0-9]/g, ''))) return `NEGRITA FUERA DE UN PORCENTAJE ${JSON.stringify(t)}`
  return s
}

const PANEL = {
  plugin: '5h',
  component: 'Pane',
  requestId: 'gps',
  props: {
    title: 'Dónde estoy',
    isFocused: false,
    bodyColumns: 32,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const RESET = '2026-11-17T15:30:00Z'
const HOME = '/Users/ana'
const RAIZ = '/Users/ana/Projects/tienda'
const WT = '/Users/ana/Projects/tienda/.claude/worktrees/wtarreglo-login'

type Git = { arbol: string; gitDir: string; ref: string } | null

const enRaiz = (ref = 'main'): Git => ({ arbol: RAIZ, gitDir: `${RAIZ}/.git`, ref })
const enWorktree = (ref = 'arreglo-login'): Git => ({ arbol: WT, gitDir: `${RAIZ}/.git/worktrees/wtarreglo-login`, ref })

// El motor de debajo: `git` responde según la carpeta que se le pida.
type Crudo = Record<string, { code: number; out: string[] }>

// `guardado`: lo que dejó en `$.store` una sesión anterior.
function motor(on: any, cwd: string, gitPorCarpeta: Record<string, Git>, crudo: Crudo = {}, guardado: Record<string, unknown> = {}) {
  const abiertos: unknown[] = []
  const estados: (string | undefined)[] = []
  const crudos: (string | undefined)[] = []
  const gits: string[] = []
  const sesion = {
    cwd,
    pct: 62 as number | undefined,
    usos: 0,
    gitRoto: false,
    limites: [
      { kind: 'five_hour', percentUsed: 91, resetsAt: RESET },
      { kind: 'seven_day', percentUsed: 12.5 },
    ] as { kind: string; percentUsed: number; resetsAt?: string }[],
  }
  // `$.store` en memoria, apuntando cada escritura.
  const almacen: Record<string, unknown> = { ...guardado }
  const guardadas: { key: string; value: unknown }[] = []
  on('store.get', (_: unknown, e: { key: string }) => ({ value: almacen[e.key] }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    guardadas.push({ key: e.key, value: JSON.parse(JSON.stringify(e.value)) })
    almacen[e.key] = e.value
    return { value: undefined }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  on('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  on('command.register', () => ({ value: { command: 'gps' } }))
  on('ui.open', (_: unknown, e: unknown) => (abiertos.push(e), { value: { isPlaced: true } }))
  on('ui.status', (_: unknown, e: { text: string | undefined }) => (crudos.push(e.text), estados.push(plano(e.text)), { value: undefined }))
  on('session.cwd', () => ({ value: sesion.cwd }))
  on('env.get', () => ({ value: HOME }))
  on('process.run', (_: unknown, e: { argv: string[]; init?: { cwd?: string } }) => {
    const dir = e.init?.cwd ?? sesion.cwd
    gits.push(dir)
    // Una máquina ahogada: git no contesta a tiempo y la llamada se rechaza.
    if (sesion.gitRoto) throw new Error('timed out')
    const c = crudo[dir]
    if (c) return { value: { exitCode: c.code, stdout: c.out.join('\n') + '\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const g = gitPorCarpeta[dir] ?? null
    return {
      value: g
        ? { exitCode: 0, stdout: [g.arbol, g.gitDir, `${RAIZ}/.git`, g.ref].join('\n') + '\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
        : { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false },
    }
  })
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: (sesion.usos++, {
      startedAt: 0,
      context: sesion.pct === undefined ? { window: 200000 } : { tokens: 124000, window: 200000, percent: sesion.pct },
      rateLimits: sesion.limites,
      cost: { usd: 1.234 },
    }),
  }))
  return { abiertos, estados, crudos, gits, sesion, guardadas }
}

const ANTES_DEL_RESET = Date.parse(RESET) - (2 * 60 + 10) * 60000

// La rama que dice el panel: la línea de estado ya no la lleva.
async function ramaEnPanel($: any): Promise<string | undefined> {
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  const n = await ui.find({ type: 'Text', text: /^rama|^sin rama/ })
  await ui.unmount()
  return n?.text
}

async function textos(ui: any): Promise<string[]> {
  const out: string[] = []
  for (const re of [/^tienda$|^Sin carpeta$/, /^rama|^sin rama/, /^~|^\//, /%$|^—$/, / de /, /reinicia|reiniciado/]) {
    const n = await ui.find({ type: 'Text', text: re })
    if (n) out.push(n.text)
  }
  return out
}

test('la app de escritorio no abre ningún panel: lo dice la línea de estado', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { abiertos, estados } = motor(on, WT, { [WT]: enWorktree() })
  await $.session.start({ cwd: WT, surface: null, isInteractive: false })
  await reloj.advance(0) // deja acabar la medida, que corre sin frenar el arranque
  const n = estados.length
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await reloj.advance(0)
  expect(abiertos.length).toBe(0)
  // Al engancharse la app se le vuelve a mandar la línea, aunque no haya cambiado.
  expect(estados.length).toBe(n + 1)
  expect(estados.at(-1)).toBe('91% (2h10m, 57%) · w 13%')
})

test('la línea lleva solo los límites; sin límites no hay línea', () => {
  const uso = (limites: { kind: string; percentUsed: number }[]) => ({ tokens: 1000, ventana: 200000, porcentaje: 62, limites, coste: null })
  expect(lineaDeEstado(null, 0)).toBeUndefined()
  expect(lineaDeEstado(uso([]), 0)).toBeUndefined()
  expect(plano(lineaDeEstado(uso([{ kind: 'spend_limit', percentUsed: 40 }, { kind: 'otro_limite', percentUsed: 5 }]), 0))).toBe(
    'gasto 40% · otro_limite 5%',
  )
  // La etiqueta del de 5 h es el nombre del plugin: va el primero aunque haya llegado después de la semana.
  expect(plano(lineaDeEstado(uso([{ kind: 'seven_day', percentUsed: 8 }, { kind: 'five_hour', percentUsed: 14 }]), 0))).toBe('14% · w 8%')
})

test('la línea no pasa de 34 letras, la semana es «w» y las 5 h van sin etiqueta', () => {
  const t = Date.parse(RESET)
  const en = (min: number) => new Date(t + min * 60_000).toISOString()
  const linea = (cinco: number, faltaCinco: number, semana: number, faltaSemana: number) =>
    plano(
      lineaDeEstado(
        {
          tokens: 1000,
          ventana: 200000,
          porcentaje: 30,
          limites: [
            { kind: 'five_hour', percentUsed: cinco, resetsAt: en(faltaCinco) },
            { kind: 'seven_day', percentUsed: semana, resetsAt: en(faltaSemana) },
          ],
          coste: null,
        },
        t,
      ),
    )!
  const dias = (d: number, h: number) => (d * 24 + h) * 60
  expect(linea(13, 118, 8, dias(6, 10))).toBe('13% (1h58m, 61%) · w 8% (9%)')
  expect(linea(91, 130, 59, dias(3, 4))).toBe('91% (2h10m, 57%) · w 59% (55%)')
  // Aunque apriete, la semana sigue diciendo el % pasado, no cuánto falta.
  expect(linea(91, 130, 63, dias(3, 4))).toBe('91% (2h10m, 57%) · w 63% (55%)')
  // La más larga que puede salir: la app corta a partir de unas 37.
  expect(linea(100, 298, 100, dias(3, 14))).toBe('100% (4h58m, 1%) · w 100% (49%)')
  for (const cinco of [0, 9, 59, 100])
    for (const semana of [0, 9, 59, 60, 100])
      for (const f5 of [1, 59, 130, 299])
        for (const f7 of [1, 45, 600, dias(3, 14), dias(6, 23)]) {
          const l = linea(cinco, f5, semana, f7)
          if (Array.from(l).length > 34) throw new Error(`pasa de 34: ${l}`)
        }
})

test('la línea lleva aire en los puntos, sin espacio al final, y solo los porcentajes en negrita', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const wt = '/Users/ana/Projects/tienda/.claude/worktrees/wtd12-28'
  const { crudos } = motor(on, wt, { [wt]: { arbol: wt, gitDir: `${RAIZ}/.git/worktrees/wtd12-28`, ref: 'd12-28' } })
  await $.session.start({ cwd: wt, surface: null, isInteractive: false })
  await reloj.advance(0)
  // Lo que recibe la app tal cual: dígitos negritas sin remates (U+1D7EC…) solo en los %.
  const a = ' · '
  expect(crudos.at(-1)).toBe(
    `\u{1d7f5}\u{1d7ed}% (2h10m, 57%)${a}w \u{1d7ed}\u{1d7ef}%`,
  )
  expect(negrita('62')).toBe('\u{1d7f2}\u{1d7ee}')
})

test('la semana dice siempre el % pasado, nunca cuánto falta; las 5 h, las dos cosas', () => {
  const t = Date.parse(RESET) - (3 * 24 * 60 + 4 * 60) * 60_000
  const uso = (semana: number) => ({
    tokens: 1000,
    ventana: 200000,
    porcentaje: 10,
    limites: [
      { kind: 'five_hour', percentUsed: 5, resetsAt: RESET },
      { kind: 'seven_day', percentUsed: semana, resetsAt: RESET },
    ],
    coste: null,
  })
  expect(plano(lineaDeEstado(uso(59), t))).toBe('5% (3d4h, 0%) · w 59% (55%)')
  expect(plano(lineaDeEstado(uso(60), t))).toBe('5% (3d4h, 0%) · w 60% (55%)')
  expect(plano(lineaDeEstado(uso(100), t))).toBe('5% (3d4h, 0%) · w 100% (55%)')
  // El gasto no tiene % de periodo: desde el 60 % sigue diciendo cuánto falta.
  const gasto = (pct: number) => ({ ...uso(5), limites: [{ kind: 'spend_limit', percentUsed: pct, resetsAt: RESET }] })
  expect(plano(lineaDeEstado(gasto(59), t))).toBe('gasto 59%')
  expect(plano(lineaDeEstado(gasto(80), t))).toBe('gasto 80% (3d4h)')
})

test('5 h y semana dicen qué % del periodo ha pasado; el gasto y lo vencido, no', () => {
  const t = Date.parse(RESET)
  const antes = (min: number) => t - min * 60_000
  // Lo del ejemplo: con 1 minuto pasado de las 5 h, 1 %, no 99; a mitad, 50.
  expect(pasadoPeriodo('five_hour', RESET, antes(299))).toBe(1)
  expect(pasadoPeriodo('five_hour', RESET, antes(150))).toBe(50)
  expect(pasadoPeriodo('five_hour', RESET, antes(300))).toBe(0)
  expect(pasadoPeriodo('five_hour', RESET, antes(279))).toBe(7)
  expect(pasadoPeriodo('seven_day', RESET, antes(7 * 24 * 60 * 0.25))).toBe(75)
  expect(pasadoPeriodo('seven_day', RESET, antes(7 * 24 * 60 - 1))).toBe(1)
  // Un reloj desfasado no da más de 100 ni menos de 0.
  expect(pasadoPeriodo('five_hour', RESET, antes(400))).toBe(0)
  expect(pasadoPeriodo('five_hour', RESET, t + 60_000)).toBe(100)
  // Hasta el reinicio, como mucho 99: el periodo aún no ha acabado.
  expect(pasadoPeriodo('five_hour', RESET, antes(1))).toBe(99)
  expect(pasadoPeriodo('seven_day', RESET, antes(60))).toBe(99)
  expect(pasadoPeriodo('five_hour', RESET, t)).toBe(100)
  expect(pasadoPeriodo('spend_limit', RESET, antes(150))).toBe(null)
  expect(pasadoPeriodo('five_hour', undefined, antes(150))).toBe(null)
  expect(pasadoPeriodo('five_hour', 'no es fecha', antes(150))).toBe(null)

  const uso = (ahora: number) => ({
    tokens: 1000,
    ventana: 200000,
    porcentaje: 10,
    limites: [
      { kind: 'five_hour', percentUsed: 40, resetsAt: RESET },
      { kind: 'spend_limit', percentUsed: 20, resetsAt: RESET },
    ],
    coste: null,
  })
  expect(plano(lineaDeEstado(uso(antes(150)), antes(150)))).toBe('40% (2h30m, 50%) · gasto 20%')
  expect(plano(lineaDeEstado(uso(t + 60_000), t + 60_000))).toBe('reiniciado · gasto reiniciado')
})

test('a 29 s del reinicio aún queda 1 min, no «ya»', () => {
  const t = Date.parse(RESET)
  expect([faltan(RESET, t - 29_000), faltan(RESET, t), faltan(RESET, t + 1000)]).toEqual(['1 min', 'ya', 'ya'])
})

test('en la línea el tiempo va sin espacios; en el panel, entero', () => {
  const t = Date.parse(RESET)
  const antes = (min: number) => t - min * 60_000
  expect([130, 120, 45, 1, (3 * 24 + 4) * 60].map(m => faltanCorto(RESET, antes(m)))).toEqual(['2h10m', '2h0m', '45m', '1m', '3d4h'])
  expect([faltanCorto(RESET, t), faltanCorto(undefined, t)]).toEqual(['ya', ''])
  expect(faltan(RESET, antes(130))).toBe('2 h 10 min')
})

test('una medida a mitad de sesión cambia la línea; repetir lo mismo no la repinta', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  const n = estados.length
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await reloj.advance(0)
  expect(estados.length).toBe(n)
  await $.session.measure({
    context: { tokens: 150000, window: 200000, percent: 75 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 95, resetsAt: RESET }],
    changed: ['context', 'rateLimits'],
  } as any)
  await reloj.advance(0)
  // El semanal no venía en la medida: se queda el que había.
  expect(estados.at(-1)).toBe('95% (2h10m, 57%) · w 13%')
})

test('en un turno largo los límites de la línea y el contexto del panel se ponen al día cada minuto', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados, sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  sesion.pct = 85
  sesion.limites = [{ kind: 'five_hour', percentUsed: 95, resetsAt: RESET }]
  await reloj.advance(60_000)
  expect(estados.at(-1)).toMatch(/^95%/)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^85%$/ }))?.text).toBe('85%')
  await ui.unmount()
})

test('tras /clear (estado vaciado sin session.start) la línea vuelve sola al minuto', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  // Lo que deja el motor al vaciar el estado: cada clave lee vacía hasta que se vuelve a escribir.
  const vaciadas = new Set<string>()
  on('state.get', (_: unknown, e: { key: string }, next: any) =>
    vaciadas.has(e.key) ? { value: { value: undefined, version: 99 } } : next(e),
  )
  on('state.set', (_: unknown, e: { key: string }, next: any) => (vaciadas.delete(e.key), next(e)))
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  vaciadas.add('lugar')
  vaciadas.add('uso')
  await reloj.advance(60_000)
  expect(estados.at(-1)).toBe('91% (2h9m, 57%) · w 13%')
})

test('un segundo session.start no deja dos temporizadores', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { gits, sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  const antes = sesion.usos
  const gitsAntes = gits.length
  // Un tic: una lectura del uso y una medida de la carpeta, no dos de cada.
  await reloj.advance(30_000)
  expect(sesion.usos - antes).toBe(1)
  expect(gits.length - gitsAntes).toBe(1)
})

test('minimizado a widget, el panel es solo la línea', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: null, isInteractive: false })
  await reloj.advance(0)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop', props: { ...PANEL.props, placement: 'widget' } })
  // El widget es un Text: la línea en llano, sin dígitos de Unicode ni aire extra.
  expect((await ui.find({ type: 'Text', text: /^91% \(/ }))?.text).toBe('91% (2h10m, 57%) · w 13%')
  expect(await ui.find({ type: 'Text', text: /^Límite/ })).toBeUndefined()
  await ui.unmount()
})

test('al acabar un turno en otra rama, el panel lo dice sin esperar al minuto', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz(), [WT]: enWorktree() })
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  expect(await ramaEnPanel($)).toBe('rama main')
  sesion.cwd = WT
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await reloj.advance(0)
  expect(await ramaEnPanel($)).toBe('rama arreglo-login · worktree')
})

test('un repo sin commits, un desnudo con worktrees y un submódulo dan el nombre del proyecto', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  const nuevo = '/Users/ana/Projects/nuevo'
  const wt1 = '/Users/ana/Projects/bare/wt1'
  const sub = '/Users/ana/Projects/tienda/.git/modules/lib/worktrees/w'
  const salidas: Crudo = {
    [nuevo]: { code: 128, out: [nuevo, `${nuevo}/.git`, `${nuevo}/.git`, 'HEAD'] },
    [wt1]: { code: 0, out: [wt1, '/Users/ana/Projects/bare/.bare/worktrees/wt1', '/Users/ana/Projects/bare/.bare', 'main'] },
    [sub]: { code: 0, out: [sub, '/Users/ana/Projects/tienda/.git/modules/lib/worktrees/w', '/Users/ana/Projects/tienda/.git/modules/lib', 'x'] },
  }
  const { sesion } = motor(on, nuevo, {}, salidas)
  on('turn.complete', () => ({ text: 'ok' }))
  const vistos: string[] = []
  await $.session.start({ cwd: nuevo, surface: 'terminal', isInteractive: true })
  for (const dir of [nuevo, wt1, sub]) {
    sesion.cwd = dir
    await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: dir, reason: 'answer' } as any)
    const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
    vistos.push((await ui.find({ type: 'Text', text: /^(nuevo|bare|lib|wt1|w|sub)$/ }))?.text ?? '?')
    vistos.push((await ui.find({ type: 'Text', text: /^rama|^sin rama/ }))?.text ?? '?')
    await ui.unmount()
  }
  expect(vistos).toEqual(['nuevo', 'sin rama', 'bare', 'rama main · worktree', 'lib', 'rama x · worktree'])
})

test('en la terminal no abre nada sin pedirlo; /gps sí', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  const { abiertos } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  expect(abiertos.length).toBe(0)
  const r = await $.command.run({ command: 'gps', args: '' } as any)
  expect(abiertos).toEqual([{ id: 'gps', title: 'Dónde estoy', columns: 34 }])
  expect((r as { text: string }).text).toBe('Panel «Dónde estoy» abierto.')
})

test('el panel dice proyecto, rama, carpeta, contexto y límites', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  motor(on, WT, { [WT]: enWorktree() })
  await $.session.start({ cwd: WT, surface: 'terminal', isInteractive: true })
  await reloj.advance(0) // deja acabar la primera lectura, que lee antes lo guardado

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANEL, surface })
    expect((await ui.find({ type: 'Text', text: /^tienda$/ }))?.text).toBe('tienda')
    expect((await ui.find({ type: 'Text', text: /^rama/ }))?.text).toBe('rama arreglo-login · worktree')
    expect((await ui.find({ type: 'Text', text: /^~\/Projects/ }))?.text).toBe('~/Projects/tienda/.claude/worktrees/wtarreglo-login')
    expect((await ui.find({ type: 'Text', text: /^62%$/ }))?.text).toBe('62%')
    expect((await ui.find({ type: 'Text', text: /124k de 200k/ }))?.text).toBe('124k de 200k · $1.23')
    expect((await ui.find({ type: 'Text', text: /Límite 5 h/ }))?.text).toBe('Límite 5 h ')
    expect((await ui.find({ type: 'Text', text: /^91%$/ }))?.text).toBe('91%')
    expect((await ui.find({ type: 'Text', text: /reinicia/ }))?.text).toBe('se reinicia en 2 h 10 min')
    expect((await ui.find({ type: 'Text', text: /Límite semanal/ }))?.text).toBe('Límite semanal ')
    expect((await ui.find({ type: 'Text', text: /^13%$/ }))?.text).toBe('13%')
    await ui.unmount()
  }
})

test('en la raíz del repo no dice worktree', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^rama/ }))?.text).toBe('rama main')
  await ui.unmount()
})

test('con HEAD suelto en un worktree dice «sin rama», y sigue marcando el worktree', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  motor(on, WT, { [WT]: enWorktree('HEAD') })
  await $.session.start({ cwd: WT, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^sin rama/ }))?.text).toBe('sin rama · worktree')
  await ui.unmount()
})

test('una ruta fuera de mi HOME no se acorta con ~', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  const fuera = '/Users/Shared/proyecto'
  motor(on, fuera, {})
  await $.session.start({ cwd: fuera, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^\/Users/ }))?.text).toBe('/Users/Shared/proyecto')
  expect(await ui.find({ type: 'Text', text: /^rama|^HEAD/ })).toBeUndefined()
  await ui.unmount()
})

test('una sesión sin carpeta lo dice', async ($, on) => {
  mock.clock(on, { now: ANTES_DEL_RESET })
  const tmp = '/Users/ana/Library/Application Support/Claude/scratch-workspaces/a/b'
  motor(on, tmp, {})
  await $.session.start({ cwd: tmp, surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Sin carpeta$/ }))?.text).toBe('Sin carpeta')
  await ui.unmount()
})

test('el fin de turno de un subagente no cambia dónde dice el panel que estoy', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const otro = '/Users/ana/Projects/tienda/.claude/worktrees/agente'
  const { gits, sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz(), [otro]: enWorktree('del-agente') })
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  // Dentro del hook de un subagente, `$.session.cwd()` responde su carpeta.
  sesion.cwd = otro
  const antes = gits.length
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' } as any)
  expect(gits.length).toBe(antes)
  await reloj.advance(0)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^rama/ }))?.text).toBe('rama main')
  await ui.unmount()
})

test('la cuenta atrás se mueve sola y, pasado el reinicio, no pinta el porcentaje viejo', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /reinicia/ }))?.text).toBe('se reinicia en 2 h 10 min')
  await reloj.advance(10 * 60000)
  expect((await ui.find({ type: 'Text', text: /reinicia/ }))?.text).toBe('se reinicia en 2 h 0 min')
  expect(estados.at(-1)).toBe('91% (2h0m, 60%) · w 13%')
  await reloj.advance(3 * 60 * 60000)
  expect((await ui.find({ type: 'Text', text: /reiniciado/ }))?.text).toBe('reiniciado; se actualiza en el próximo turno')
  expect(await ui.find({ type: 'Text', text: /^91%$/ })).toBeUndefined()
  expect(estados.at(-1)).toBe('reiniciado · w 13%')
  await ui.unmount()
})

test('miles no escribe 1000k', () => {
  expect([miles(999), miles(1500), miles(999_600), miles(1_000_000), miles(1_000_001), miles(1_050_000)]).toEqual([
    '999',
    '2k',
    '1M',
    '1M',
    '1M',
    '1.1M',
  ])
})

// --- Campos que no se caen y refrescos a tiempo ---

const LLENA = '91% (2h10m, 57%) · w 13%'

// El estado que deja el motor tras /clear: cada clave lee vacía hasta que se vuelve a escribir.
function vaciable(on: any): Set<string> {
  const vaciadas = new Set<string>()
  on('state.get', (_: unknown, e: { key: string }, next: any) =>
    vaciadas.has(e.key) ? { value: { value: undefined, version: 99 } } : next(e),
  )
  on('state.set', (_: unknown, e: { key: string }, next: any) => (vaciadas.delete(e.key), next(e)))
  return vaciadas
}

test('una respuesta que no trae los límites no los borra de la línea', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  expect(estados.at(-1)).toBe(LLENA)
  // Una respuesta sin cabeceras de límites (un subagente, el modelo de un mod, un error).
  await $.session.measure({ context: { tokens: 130000, window: 200000, percent: 65 }, rateLimits: [], changed: ['context', 'rateLimits'] } as any)
  await reloj.advance(0)
  expect(estados.at(-1)).toBe('91% (2h10m, 57%) · w 13%')
  // Una que solo trae el de 5 h lo cambia y deja el semanal como estaba.
  await $.session.measure({
    context: { tokens: 130000, window: 200000, percent: 65 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 93, resetsAt: RESET }],
    changed: ['rateLimits'],
  } as any)
  await reloj.advance(0)
  expect(estados.at(-1)).toBe('93% (2h10m, 57%) · w 13%')
})

test('sin cifra de contexto (recién compactado) el panel dice «—» en vez de quitarlo', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  await $.session.measure({ context: { window: 200000 }, rateLimits: [], changed: ['context'] } as any)
  await reloj.advance(0)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^—$/ }))?.text).toBe('—')
  expect((await ui.find({ type: 'Text', text: /^de 200k/ }))?.text).toMatch(/^de 200k/)
  await ui.unmount()
})

test('un git que no contesta a tiempo no borra el proyecto ni la rama, y se reintenta', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados, sesion, gits } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  sesion.gitRoto = true
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as any)
  await reloj.advance(0)
  expect(estados.at(-1)).toBe(LLENA)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^rama/ }))?.text).toBe('rama main')
  await ui.unmount()
  // Al siguiente tic se vuelve a preguntar a git.
  const antes = gits.length
  sesion.gitRoto = false
  await reloj.advance(30_000)
  expect(gits.length).toBeGreaterThan(antes)
})

test('tras /clear la línea vuelve entera enseguida, sin esperar al minuto', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  const vaciadas = vaciable(on)
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  const n = estados.length
  vaciadas.add('lugar')
  vaciadas.add('uso')
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} } as any)
  await reloj.advance(2_000)
  expect(estados.length).toBeGreaterThan(n)
  expect(estados.at(-1)).toBe(LLENA)
})

test('tras /clear, la primera medida ya trae los límites, y el panel la rama', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  const vaciadas = vaciable(on)
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  vaciadas.add('lugar')
  vaciadas.add('uso')
  await $.session.measure({
    context: { tokens: 20000, window: 200000, percent: 10 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 91, resetsAt: RESET },
      { kind: 'seven_day', percentUsed: 12.5 },
    ],
    changed: ['context'],
  } as any)
  await reloj.advance(0)
  expect(estados.at(-1)).toBe('91% (2h10m, 57%) · w 13%')
  expect(await ramaEnPanel($)).toBe('rama main')
})

test('una sesión nueva enseña los límites de la última lectura hasta su primera respuesta', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { estados, sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz() }, {}, {
    limites: [
      { kind: 'five_hour', percentUsed: 80, resetsAt: RESET },
      { kind: 'seven_day', percentUsed: 40 },
    ],
  })
  sesion.pct = undefined
  sesion.limites = []
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  expect(estados.at(-1)).toBe('80% (2h10m, 57%) · w 40%')
})

test('la lectura de límites se guarda para la próxima sesión', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { guardadas } = motor(on, RAIZ, { [RAIZ]: enRaiz() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  expect(guardadas).toEqual([
    {
      key: 'limites',
      value: [
        { kind: 'five_hour', percentUsed: 91, resetsAt: RESET },
        { kind: 'seven_day', percentUsed: 12.5 },
      ],
    },
  ])
  // La misma lectura en el tic siguiente no se vuelve a escribir.
  await reloj.advance(30_000)
  expect(guardadas.length).toBe(1)
})

test('si cambia la rama a mitad de un turno largo, el panel lo dice en menos de un minuto', async ($, on) => {
  const reloj = mock.clock(on, { now: ANTES_DEL_RESET })
  const { sesion } = motor(on, RAIZ, { [RAIZ]: enRaiz(), [WT]: enWorktree() })
  await $.session.start({ cwd: RAIZ, surface: 'terminal', isInteractive: true })
  await reloj.advance(0)
  sesion.cwd = WT
  await reloj.advance(30_000)
  expect(await ramaEnPanel($)).toBe('rama arreglo-login · worktree')
})
