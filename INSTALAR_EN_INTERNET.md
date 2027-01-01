# Instalar ACCESS CONTROL HUB en internet GRATIS (paso a paso)

Al terminar tendrá una dirección como `https://access-control-hub-xxxx.onrender.com` que se abre desde Google en cualquier computadora, tableta o celular, sin cuenta de Claude y **sin pagar**. No necesita escribir comandos.

Usará tres servicios gratuitos:
- **GitHub**: guarda los archivos del sistema.
- **Supabase**: guarda sus datos (empleados, asistencias, etc.).
- **Render**: mantiene el sistema funcionando en internet.

> Plan gratuito: si nadie usa el sistema durante 15 minutos, Render lo "duerme". La siguiente persona que lo abra esperará **alrededor de un minuto** mientras despierta. Sus datos no se pierden.

---

## Parte 1. GitHub (10 minutos)

1. Descomprima `access-control-hub.zip` (clic derecho › **Extraer todo**). Quedará una carpeta **access-control-hub**.
2. Entre a **github.com** › **Sign up** y cree su cuenta gratuita.
3. Presione **+** (arriba a la derecha) › **New repository**.
4. Nombre: `access-control-hub`. Marque **Private**. Presione **Create repository**.
5. Haga clic en el enlace **uploading an existing file**.
6. Abra la carpeta **access-control-hub** en su computadora, seleccione **todo lo que hay adentro** (Ctrl + A) y arrástrelo a la página.
7. Cuando termine de cargar, presione **Commit changes**.

## Parte 2. Supabase (5 minutos)

1. Entre a **supabase.com** › **Start your project** y entre con su cuenta de GitHub.
2. Presione **New project**. Escriba un nombre (por ejemplo `access-control-hub`), invente una contraseña de base de datos (no la usará) y elija la región más cercana. Presione **Create new project** y espere 1–2 minutos.
3. En el menú de la izquierda vaya a **Project Settings** (engrane) › **API Keys** (o **API**).
4. Copie y guarde en el Bloc de notas dos datos:
   - **Project URL** (algo como `https://abcdefgh.supabase.co`; también aparece en **Project Settings › Data API**).
   - La **clave secreta**: en la pestaña de claves, la **Secret key** (`sb_secret_…`) o, si su panel muestra claves "legacy", la **service_role**. Presione **Reveal** y cópiela.

   ⚠️ No comparta esta clave con nadie.

## Parte 3. Render (10 minutos)

1. Entre a **render.com** › **Get Started** y entre con su cuenta de GitHub.
2. Presione **New +** › **Blueprint** y elija su repositorio **access-control-hub** (si no aparece, presione **Configure account** y dé acceso a ese repositorio).
3. Render le pedirá dos datos:
   - **SUPABASE_URL** → pegue la *Project URL*.
   - **SUPABASE_SERVICE_KEY** → pegue la *clave secreta*.
4. Presione **Apply** (o **Deploy Blueprint**). Use el plan **Free**; no necesita tarjeta.
5. Espere de 3 a 5 minutos hasta que diga **Live** (en verde) y abra su dirección `https://access-control-hub-xxxx.onrender.com`.

## Parte 4. Primer ingreso (2 minutos)

1. Aparecerá la pantalla **Primer uso**. Escriba su empresa, su nombre, su correo y una contraseña, y presione **Crear y entrar**.
2. **Hágalo en cuanto el sitio esté listo**: esta pantalla aparece una sola vez y quien la llene primero será el superadministrador.

## Direcciones para su personal

| Quién | Dirección |
|---|---|
| Usted y su equipo | `https://SU-DIRECCION.onrender.com` |
| Kiosco checador | `https://SU-DIRECCION.onrender.com/kiosco` |

Para el kiosco: en **Configuración › Dispositivos** registre un dispositivo tipo *Kiosco checador*, marque *Autorizado como reloj checador*, copie la llave y péguela la primera vez que abra `/kiosco` en la tableta.

## Avisos por correo (opcional, gratis)

El sistema puede mandar un recordatorio al empleado que no ha checado su entrada y un resumen semanal de asistencia a Dirección. Usa **Brevo**, que permite 300 correos al día gratis y no pide tarjeta.

1. Cree su cuenta en **brevo.com** (botón *Sign up free*).
2. Registre el correo que enviará los avisos: menú de su cuenta › **Senders, Domains & Dedicated IPs** › **Senders** › **Add a sender**. Brevo le manda un correo para confirmarlo. Use de preferencia un correo de su dominio (por ejemplo `soporte@flapconsultores.com`); los correos de Gmail o Hotmail como remitente suelen llegar a spam.
3. Genere la clave: menú de su cuenta › **SMTP & API** › pestaña **API Keys** › **Generate a new API key**. Cópiela (empieza con `xkeysib-`). No la comparta con nadie.
4. En Render › su servicio › **Environment** agregue:
   - `BREVO_API_KEY` = la clave del paso 3
   - `MAIL_FROM` = el correo confirmado del paso 2
   - `MAIL_FROM_NAME` = `FLAP Consultores` (opcional)
5. Guarde. Cuando Render diga **Live**, entre a **Configuración › Avisos por correo**, active lo que quiera y presione **Enviarme un correo de prueba**.

Los correos salen mientras el sistema está encendido; con el kiosco abierto en horario laboral se mantiene despierto.

## Cómo se protegen sus datos

- Cada cambio se copia a Supabase en menos de 20 segundos, y al "dormirse" se guarda lo último.
- En **Configuración › Respaldos** verá "Respaldo continuo en Supabase activo" y la hora de la última copia.
- Si Supabase no respondiera al despertar, el sistema **no arranca** en lugar de empezar vacío, para no perder información.
- Supabase gratuito pausa los proyectos con poca actividad durante una semana. El sistema hace una consulta cada 6 horas para evitarlo, pero si llegara a pausarse, Supabase le avisa por correo: entre a supabase.com, abra el proyecto y presione **Restore project**. Sus datos se conservan; mientras tanto el sistema no arranca, para protegerlos.

## Si algo sale mal

- **No dice Live:** en Render abra el servicio › **Logs** y mande una captura.
- **Error de Supabase en los Logs:** revise que copió bien la URL y la clave secreta en Render › su servicio › **Environment**.
- **No aparece "Primer uso":** alguien ya lo llenó. Si no fue usted, avíseme.
