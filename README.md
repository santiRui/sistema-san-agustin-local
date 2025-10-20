# sistema-san-agustin-local

App de Electron para:

- Detectar puertos COM disponibles (botón "Actualizar"). Si no hay, muestra leyenda.
- Abrir/Cerrar una balanza Novel Kretz ECO 2 por puerto serie.
- Parsear el peso recibido y enviarlo a Supabase en la tabla `lecturas_balanza` con campos `fecha_lectura` (ISO) y `peso`.
- Mostrar logs de estados y lecturas.

## Requisitos

- Node.js 18+
- Windows (probado), con el driver del adaptador USB/Serial (FTDI/Prolific) instalado.

## Variables de entorno

Crea un archivo `.env` a partir de `.env.example`:

```
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_ANON_KEY=eyJ...
```

## Instalación

```
npm install --save-dev electron
npm install serialport @serialport/parser-readline dotenv @supabase/supabase-js
```

## Ejecutar

```
npm start
```

## Uso

1. Pulsa "Actualizar" para listar los puertos COM. Si aparece tu adaptador, haz clic en el elemento para autocompletar el campo de puerto.
2. Ajusta el `BaudRate` si tu balanza usa otro (por defecto 9600).
3. Pulsa "Abrir balanza". Los mensajes llegarán a "Logs". Cada lectura detectada se enviará a Supabase.
4. "Probar conexión" valida que las variables de Supabase estén correctas.
5. "Iniciar polling" envía un `\r` cada 1s (puede ayudar con algunos equipos). "Detener polling" lo para.

## Notas

- El parser de peso (`parseWeight`) extrae el último número presente en la línea, tolerando coma o punto decimal. Ajusta según el protocolo específico de tu equipo si fuera necesario.
- La UI está en `src/index.html`, el proceso principal en `src/main.js` y el `preload` en `src/preload.js`.
