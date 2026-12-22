# 5h

Un plugin de Claude Code que enseña siempre, en la línea de estado, cuánto llevas gastado de tus límites de uso y cuánto del periodo ha pasado ya. Los textos están en español.

```
5h  91% (2h10m, 57%) · w 13% (29%)
```

- **91 %** — lo gastado del límite de 5 horas.
- **(2h10m, 57%)** — faltan 2 h 10 min para que se reinicie y ha pasado el 57 % de las 5 horas. Si lo gastado va por delante de ese porcentaje, vas más deprisa de la cuenta.
- **w 13% (29%)** — lo mismo para el límite semanal: 13 % gastado, 29 % de la semana pasada.

La orden `/gps` abre un panel con el proyecto, la rama, el contexto usado, el coste de la sesión y los límites con barras.

## Instalar

En una sesión de Claude Code en la terminal:

```
/plugin install 5h --marketplace cmdelaosa/claude-5h
```

Desde la consola:

```
claude plugin install 5h --marketplace cmdelaosa/claude-5h
```

En la app de escritorio: **+** junto a la caja de escribir → **Plugins** → **Add marketplace** con `cmdelaosa/claude-5h` → **Add plugin**.

Hace falta una versión de Claude Code que admita plugins con módulo de hooks (probado con la 2.1.353).

## Qué lee

Los límites y el contexto que da la propia sesión, y `git rev-parse` para saber el proyecto y la rama. La última lectura de los límites se guarda en tu equipo para enseñarla al abrir otra sesión. No envía nada a ningún sitio.

## Desarrollo

```
claude plugin validate .
claude plugin test .
```

## Licencia

[MIT](LICENSE).
