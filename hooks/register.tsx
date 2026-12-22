import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit, SessionCost } from 'claude-code'

import type { Limite, Lugar, Uso } from '../types'

// El plugin se llama «5h» en el manifiesto porque la app pinta su nombre delante de la
// línea: hace de etiqueta del primer límite. La carpeta, el panel y la orden son «gps».
//
// Cambia la etiqueta cuando cambien los campos: rechaza lo que guardó una
// versión anterior, que sobrevive a una recarga.
const lugar = atom({ plugin: '5h', key: 'lugar' } as const, null, { shape: 'lugar-2' })
const uso = atom({ plugin: '5h', key: 'uso' } as const, null, { shape: 'uso-1' })

const PANEL = 'gps'
const TITULO = 'Dónde estoy'
// El panel completo solo se abre al pedirlo con /gps; lo de siempre a la vista
// va en la línea de estado, bajo la caja de escribir. `columns` es el ancho del
// panel acoplado: su contenido no pasa de 31 columnas.
const ABRIR = { id: PANEL, title: TITULO, columns: 34 } as const
// Cada medio minuto se vuelven a medir la carpeta y el uso y a pintar, para que ni
// la rama ni el contexto se queden parados en un turno largo, ni «se reinicia en …»
// en la misma cifra.
const REFRESCO_MS = 30_000
// Tras /clear el motor vacía el estado del mod después de avisar: se espera un poco
// antes de volver a medir.
const TRAS_CLEAR_MS = 1_000
// Lo que se le deja a git: en una máquina ahogada, 3 s se quedaban cortos.
const GIT_MS = 10_000
// La última lectura de los límites, en `$.store`: son de la cuenta, no de la sesión,
// así que una sesión nueva los enseña hasta que llega su primera respuesta.
const GUARDADO = 'limites'

// `corto` es la etiqueta en la línea: el de 5 h va primero y la suya es el nombre del plugin.
const LIMITES: Record<string, { largo: string; corto: string }> = {
  five_hour: { largo: 'Límite 5 h', corto: '' },
  seven_day: { largo: 'Límite semanal', corto: 'w' },
  spend_limit: { largo: 'Gasto', corto: 'gasto' },
}

function nombreLimite(kind: string, forma: 'largo' | 'corto'): string {
  return Object.hasOwn(LIMITES, kind) ? LIMITES[kind][forma] : kind
}

// Lo que pintan el panel y la línea de un límite. Pasada la hora de reinicio, el
// porcentaje guardado ya no vale: se dice y no se pinta.
function estadoLimite(lim: Limite, ahora: number) {
  const cuando = faltan(lim.resetsAt, ahora)
  const vencido = cuando === 'ya'
  return { cuando, vencido, pct: vencido ? 0 : lim.percentUsed }
}

// Lo último que se pintó en la línea (null: nada en esta sesión) y el número del
// último pintado empezado, para que uno más viejo que acabe tarde no lo pise.
let ultimaLinea: string | undefined | null = null
let pintados = 0
// El temporizador del minuto: un session.start repetido (activar el mod otra vez)
// no debe dejar dos.
let tic: { cancel: () => void } | null = null
// Una medida de la carpeta en marcha: un pintado que no encuentra el lugar no lanza otra.
let midiendo = false
// El número de la última medida empezada: una más vieja que acabe tarde no la pisa.
let medidas = 0
// Los límites tal como se guardaron por última vez (undefined: aún sin leer).
let guardados: Limite[] | undefined

function base(ruta: string): string {
  const partes = ruta.replace(/\/+$/, '').split('/')
  return partes[partes.length - 1] || ruta
}

function padre(ruta: string): string {
  return ruta.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'
}

// El nombre del proyecto sale de la carpeta git común, que es la misma en todos sus worktrees.
function nombreRepo(comun: string, arbol: string): string {
  if (comun.includes('/.git/modules/')) return base(comun) // submódulo
  const b = base(comun)
  if (b === '.git' || b.startsWith('.')) return base(padre(comun)) // repo/.git, repo/.bare
  if (b.endsWith('.git')) return b.slice(0, -'.git'.length) || b // repo.git, desnudo
  return base(arbol)
}

export function corta(ruta: string, home: string | undefined): string {
  const h = home?.replace(/\/+$/, '')
  if (!h) return ruta
  return ruta === h ? '~' : ruta.startsWith(h + '/') ? '~' + ruta.slice(h.length) : ruta
}

// `git` = las cuatro líneas de `rev-parse --path-format=absolute --show-toplevel
// --git-dir --git-common-dir --abbrev-ref HEAD`, o null fuera de un repositorio.
export function aLugar(cwd: string, git: string[] | null, home: string | undefined): Lugar {
  const sinCarpeta = cwd.includes('/scratch-workspaces/')
  const [arbol, gitDir, comun, ref] = git ?? []
  const enRepo = Boolean(arbol && gitDir && comun)
  return {
    proyecto: sinCarpeta ? 'Sin carpeta' : arbol && comun ? nombreRepo(comun, arbol) : base(cwd),
    rama: enRepo && ref && ref !== 'HEAD' ? ref : null,
    ruta: sinCarpeta ? 'carpeta temporal de esta sesión' : corta(cwd, home),
    enRepo,
    esWorktree: enRepo && gitDir !== comun,
    sinCarpeta,
  }
}

export function aUso(context: SessionContextUsage, rateLimits: SessionRateLimit[], cost?: SessionCost): Uso {
  return {
    tokens: context.tokens ?? null,
    ventana: context.window,
    porcentaje: context.percent ?? null,
    limites: rateLimits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
    coste: cost?.usd ?? null,
  }
}

// Una respuesta puede no traer algún límite (la de un subagente, la del modelo de un
// mod, un error): lo que no trae se queda como estaba, en su sitio; lo que trae, nuevo.
export function juntaLimites(antes: Limite[], ahora: Limite[]): Limite[] {
  const nuevos = new Map(ahora.map(l => [l.kind, l]))
  const juntos = antes.map(l => nuevos.get(l.kind) ?? l)
  for (const l of ahora) if (!antes.some(a => a.kind === l.kind)) juntos.push(l)
  return juntos
}

function esLimites(v: unknown): v is Limite[] {
  return (
    Array.isArray(v) &&
    v.every(l => l && typeof l === 'object' && typeof l.kind === 'string' && typeof l.percentUsed === 'number')
  )
}

export function miles(n: number): string {
  const m = Math.round(n / 1000)
  if (m >= 1000) {
    const mm = Math.round(n / 100_000) / 10
    return `${Number.isInteger(mm) ? mm : mm.toFixed(1)}M`
  }
  if (n >= 1000) return `${m}k`
  return String(n)
}

function porciento(pct: number): string {
  return `${Math.round(pct)}%`
}

export function barra(pct: number, ancho: number): [string, string] {
  const llenas = Math.max(0, Math.min(ancho, Math.round((pct / 100) * ancho)))
  return ['█'.repeat(llenas), '░'.repeat(ancho - llenas)]
}

export function colorDe(pct: number): 'success' | 'warning' | 'error' {
  return pct >= 85 ? 'error' : pct >= 60 ? 'warning' : 'success'
}

export function faltan(resetsAt: string | undefined, ahora: number): string {
  if (!resetsAt) return ''
  const t = Date.parse(resetsAt)
  if (!Number.isFinite(t)) return ''
  // Hacia arriba: con 29 s por delante quedan «1 min», no «ya».
  const min = Math.ceil((t - ahora) / 60000)
  if (min <= 0) return 'ya'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ${min % 60} min`
  const d = Math.floor(h / 24)
  return `${d} d ${h % 24} h`
}

// El tiempo que falta, sin espacios, para la línea: «2h10m», «3d4h», «45m». El panel
// tiene sitio y usa la forma larga.
export function faltanCorto(resetsAt: string | undefined, ahora: number): string {
  return faltan(resetsAt, ahora).replace(/ min$/, 'm').replace(/ /g, '')
}

// Cuánto dura cada periodo: con la hora de reinicio sale qué parte ya ha pasado.
// El gasto no tiene periodo fijo.
const PERIODO_MS: Record<string, number> = {
  five_hour: 5 * 3_600_000,
  seven_day: 7 * 86_400_000,
}

// El % del periodo que ya ha pasado (null: sin periodo o sin hora), para compararlo
// con lo gastado: a 2 h 30 min del reinicio de 5 h, 50. Hacia arriba: con 1 minuto
// pasado, 1. La cuenta va en enteros: con decimales, 21 min (justo 7 %) salía 8.
// Antes del reinicio no pasa de 99: al subir, la semana diría 100 en su última hora larga.
export function pasadoPeriodo(kind: string, resetsAt: string | undefined, ahora: number): number | null {
  if (!Object.hasOwn(PERIODO_MS, kind) || !resetsAt) return null
  const t = Date.parse(resetsAt)
  if (!Number.isFinite(t)) return null
  const periodo = PERIODO_MS[kind]
  return Math.max(0, Math.min(t > ahora ? 99 : 100, Math.ceil(((periodo - (t - ahora)) * 100) / periodo)))
}

// La línea de estado es texto llano: la app no deja negrita. Los porcentajes van en
// dígitos negritas sin remates de Unicode (U+1D7EC…, que casan con la letra de la app).
// Los puntos llevan un espacio normal a cada lado: lo más fino que se lee.
// Aire al final no cabe: la app recorta cualquier espacio del final de la línea.
const SEPARADOR = ' · '

export function negrita(texto: string): string {
  return texto.replace(/[0-9]/g, d => String.fromCodePoint(0x1d7ec + Number(d)))
}

// La línea lleva solo los límites: proyecto, rama y contexto ya los enseña la app, y
// siguen en /gps. La app la pone entre la rama y el modelo; si no cabe entera la corta a
// 32 anchos de «0» (`max-w-[32ch]`, app 19.9903.1), que son unas 37 letras: con los dos
// límites de siempre, la más larga es de 34.

// El gasto no tiene % de periodo: su reinicio se dice cuando ya aprieta. La semana no lo
// dice nunca, solo su %: cuánto falta está en /gps.
const AVISO_PCT = 60

// Una línea: «91% (2h10m, 57%) · w 13% (29%)», las 5 h y la semana. Lo de dentro del
// paréntesis es el tiempo: cuánto falta para el reinicio y qué % del periodo ha pasado,
// sin negrita para que no se confunda con lo gastado. La semana solo dice el %, aunque
// apriete: cuánto falta está en /gps. Sin límites que enseñar, no hay línea.
// `llano`, para el widget, que es un Text: sin negrita.
export function lineaDeEstado(u: Uso | null, ahora: number, llano = false): string | undefined {
  if (!u || u.limites.length === 0) return undefined
  // El de 5 h siempre el primero, pegado al nombre del plugin: `juntaLimites` deja al final el
  // que llega más tarde.
  const es5h = (l: Limite) => Number(l.kind === 'five_hour')
  const enOrden = [...u.limites].sort((a, b) => es5h(b) - es5h(a))
  return enOrden.map(lim => textoLimite(lim, ahora, llano)).join(SEPARADOR)
}

function textoLimite(lim: Limite, ahora: number, llano: boolean): string {
  const nombre = nombreLimite(lim.kind, 'corto')
  const e = estadoLimite(lim, ahora)
  if (e.vencido) return [nombre, 'reiniciado'].filter(Boolean).join(' ')
  const esCorto = lim.kind === 'five_hour'
  const conTiempo = esCorto || (lim.kind !== 'seven_day' && e.pct >= AVISO_PCT)
  const cuando = conTiempo ? faltanCorto(lim.resetsAt, ahora) : ''
  const pasado = pasadoPeriodo(lim.kind, lim.resetsAt, ahora)
  const tiempo = [cuando, pasado !== null ? porciento(pasado) : ''].filter(Boolean).join(', ')
  const gastado = llano ? porciento(e.pct) : negrita(porciento(e.pct))
  return [nombre, gastado, tiempo && `(${tiempo})`].filter(Boolean).join(' ')
}

// La línea es cosmética: un fallo al pintarla no rompe a quien la pidió.
async function pintaEstado($: EngineInterface): Promise<void> {
  const mio = ++pintados
  try {
    const [l, u, ahora] = await Promise.all([read($, lugar), read($, uso), $.clock.now()])
    if (mio !== pintados) return // ya hay uno más nuevo en marcha
    // Sin lugar, el estado se ha vaciado (/clear): se mide ya, y esa medida repinta.
    if (!l && !midiendo) void medirLugar($).catch(() => null)
    const linea = lineaDeEstado(u, ahora)
    if (linea === ultimaLinea) return // repintar lo mismo hace saltar el aviso fijo
    $.ui.status(linea)
    ultimaLinea = linea
  } catch {
    // se vuelve a intentar en el siguiente tic
  }
}

async function limitesGuardados($: EngineInterface): Promise<Limite[]> {
  if (guardados === undefined) {
    const v = await $.store.get(GUARDADO).catch(() => undefined)
    guardados = esLimites(v) ? v : []
  }
  return guardados
}

// Toda medida del uso pasa por aquí: los límites que no trae se conservan (de esta
// sesión o, en una nueva, de la última lectura guardada) y la lectura se guarda.
async function guardaUso($: EngineInterface, context: SessionContextUsage, rateLimits: SessionRateLimit[], cost?: SessionCost) {
  const previos = await limitesGuardados($)
  const nuevo = aUso(context, rateLimits, cost)
  let limites = nuevo.limites
  await update($, uso, antes => {
    limites = juntaLimites(antes && antes.limites.length > 0 ? antes.limites : previos, nuevo.limites)
    return { ...nuevo, limites }
  })
  if (rateLimits.length > 0 && JSON.stringify(limites) !== JSON.stringify(guardados)) {
    guardados = limites
    await $.store.set(GUARDADO, limites).catch(() => null)
  }
}

async function leerUso($: EngineInterface): Promise<void> {
  const u = await $.session.usage().catch(() => null)
  if (u) await guardaUso($, u.context, u.rateLimits, u.cost).catch(() => null)
}

// En cada tic: la carpeta y la rama (pueden cambiar a mitad de un turno largo) y el
// uso de ahora (en un turno largo no llega ningún session.measure).
async function refrescar($: EngineInterface): Promise<void> {
  const l = await read($, lugar).catch(() => null)
  if (!l) ultimaLinea = null // la línea que hubiera puede no estar ya en pantalla
  await leerUso($)
  await medirLugar($).catch(() => pintaEstado($)) // la medida acaba pintando
}

async function medirLugar($: EngineInterface, cwd?: string): Promise<void> {
  const mia = ++medidas
  midiendo = true
  try {
    const dir = cwd ?? (await $.session.cwd())
    const [r, home] = await Promise.all([
      $.process
        .run(['git', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--abbrev-ref', 'HEAD'], {
          cwd: dir,
          timeoutMs: GIT_MS,
        })
        .catch(() => null),
      $.env.get('HOME').catch(() => undefined),
    ])
    // git no ha contestado (tardó demasiado, no arrancó): no es «fuera de un repo».
    // Si ya se sabía dónde estaba esta misma carpeta, se queda; el tic lo reintenta.
    const previo = r ? null : await read($, lugar).catch(() => null)
    const conserva = previo !== null && previo.ruta === aLugar(dir, null, home).ruta
    // Sin ningún commit (rama por nacer), `--abbrev-ref HEAD` falla y git sale con 128,
    // pero las tres rutas ya están impresas: valen igual, y la rama queda sin nombre.
    const salida = r ? r.stdout.trim().split('\n') : []
    const lineas = r && r.exitCode === 0 ? salida : salida.length >= 3 ? salida.slice(0, 3) : null
    const nuevo = aLugar(dir, lineas, home)
    // Si ya hay una medida más nueva en marcha, esa es la que escribe.
    if (!conserva && mia === medidas) await update($, lugar, () => nuevo)
  } finally {
    if (mia === medidas) midiendo = false
  }
  await pintaEstado($)
}

async function abrir($: EngineInterface) {
  return $.ui.open(ABRIR).catch((err: unknown) => ({ isPlaced: false as const, reason: String(err) }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command
      .register({ name: 'gps', description: 'Abre el panel con proyecto, rama, contexto y límites' })
      .catch(() => null)
    ultimaLinea = null
    tic?.cancel()
    tic = $.clock.every(REFRESCO_MS, () => {
      $.ui.invalidate('ui.render')
      void refrescar($)
    })
    void medirLugar($, e.cwd).catch(() => null)
    void leerUso($).then(() => pintaEstado($))
    return next(e)
  })

  // Una superficie que se engancha (la app de escritorio) recibe la línea otra vez.
  on('session.attach', async ($, e, next) => {
    ultimaLinea = null
    void pintaEstado($)
    return next(e)
  })

  on('command.run', { command: 'gps' }, async $ => {
    const r = await abrir($)
    return { text: r.isPlaced ? 'Panel «Dónde estoy» abierto.' : `El panel «Dónde estoy» no se ha podido mostrar: ${r.reason}` }
  })

  // Tras /clear no llega session.start: el estado se vacía y la línea se rehace al
  // momento, no al siguiente tic.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      ultimaLinea = null
      $.clock.after(TRAS_CLEAR_MS, () => void refrescar($))
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await guardaUso($, e.context, e.rateLimits, e.cost).catch(() => null)
    void pintaEstado($)
    return next(e)
  })

  // La carpeta o la rama pueden cambiar a mitad de conversación (worktree, checkout).
  // Solo el bucle principal: un subagente mediría su propia carpeta.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) void medirLugar($).catch(() => null)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const [l, u, ahora] = await Promise.all([read($, lugar), read($, uso), $.clock.now()])
    // Minimizado a widget en la app de escritorio, el panel es solo la línea.
    if (e.props.placement === 'widget') {
      return (
        <Text dimColor wrap="truncate-end">
          {lineaDeEstado(u, ahora, true) ?? (u ? 'Límites: sin datos' : 'Midiendo…')}
        </Text>
      )
    }
    const ancho = Math.max(8, Math.min(30, e.props.bodyColumns - 1))

    const filas = []
    if (l) {
      filas.push(
        <Text key="p" bold color={l.sinCarpeta ? 'warning' : 'claude'} wrap="truncate-end">
          {l.proyecto}
        </Text>,
      )
      if (l.enRepo) {
        filas.push(
          <Text key="r" color="suggestion" wrap="truncate-end">
            {`${l.rama ? `rama ${l.rama}` : 'sin rama'}${l.esWorktree ? ' · worktree' : ''}`}
          </Text>,
        )
      }
      filas.push(
        <Text key="c" dimColor wrap="truncate-start">
          {l.ruta}
        </Text>,
      )
    }
    if (u) {
      const pct = u.porcentaje ?? 0
      const [lleno, vacio] = barra(pct, ancho)
      filas.push(
        <Box key="ctx-t" flexDirection="row" marginTop={1}>
          <Text>{'Contexto '}</Text>
          <Text bold color={colorDe(pct)}>{u.porcentaje === null ? '—' : porciento(pct)}</Text>
        </Box>,
        <Box key="ctx-b" flexDirection="row">
          <Text color={colorDe(pct)}>{lleno}</Text>
          <Text dimColor>{vacio}</Text>
        </Box>,
        <Text key="ctx-d" dimColor>
          {(u.tokens === null ? `de ${miles(u.ventana)}` : `${miles(u.tokens)} de ${miles(u.ventana)}`) +
            (u.coste !== null ? ` · $${u.coste.toFixed(2)}` : '')}
        </Text>,
      )
      for (const lim of u.limites) {
        const { cuando, vencido, pct: pctLim } = estadoLimite(lim, ahora)
        const [ll, va] = barra(pctLim, ancho)
        const nombre = nombreLimite(lim.kind, 'largo')
        filas.push(
          <Box key={`${lim.kind}-t`} flexDirection="row" marginTop={1}>
            <Text>{`${nombre} `}</Text>
            <Text bold color={colorDe(pctLim)}>{vencido ? '—' : porciento(pctLim)}</Text>
          </Box>,
          <Box key={`${lim.kind}-b`} flexDirection="row">
            <Text color={colorDe(pctLim)}>{ll}</Text>
            <Text dimColor>{va}</Text>
          </Box>,
        )
        if (cuando) {
          filas.push(
            <Text key={`${lim.kind}-d`} dimColor>
              {vencido ? 'reiniciado; se actualiza en el próximo turno' : `se reinicia en ${cuando}`}
            </Text>,
          )
        }
      }
      if (u.limites.length === 0) {
        filas.push(
          <Text key="sin" dimColor>
            {'Límites: sin datos'}
          </Text>,
        )
      }
    }
    if (filas.length === 0) {
      filas.push(
        <Text key="vacio" dimColor>
          {'Midiendo…'}
        </Text>,
      )
    }

    return <Box flexDirection="column">{filas}</Box>
  })
}
