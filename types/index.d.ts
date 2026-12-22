export type Lugar = {
  proyecto: string
  rama: string | null
  ruta: string
  enRepo: boolean
  esWorktree: boolean
  sinCarpeta: boolean
}

export type Limite = { kind: string; percentUsed: number; resetsAt?: string }

export type Uso = {
  tokens: number | null
  ventana: number
  porcentaje: number | null
  limites: Limite[]
  coste: number | null
}

declare module 'claude-code' {
  interface PluginState {
    '5h': { lugar: Shaped<Lugar | null>; uso: Shaped<Uso | null> }
  }
}
