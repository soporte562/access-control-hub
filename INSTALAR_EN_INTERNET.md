# Instalar ACCESS CONTROL HUB en internet (paso a paso)

Al terminar tendrá una dirección como `https://access-control-hub-xxxx.onrender.com` que se abre desde Google en cualquier computadora, tableta o celular, sin cuenta de Claude. No necesita escribir comandos.

**Costo aproximado:** 7 USD al mes (servidor) + 0.25 USD al mes (1 GB para guardar los datos). Se cobra a una tarjeta.

---

## Parte 1. Subir el sistema a GitHub (10 minutos)

GitHub es un sitio gratuito donde se guardan los archivos del sistema.

1. Descomprima `access-control-hub.zip` (clic derecho › **Extraer todo**). Quedará una carpeta llamada **access-control-hub**.
2. Entre a **github.com** y presione **Sign up**. Cree su cuenta gratuita con su correo.
3. Ya dentro, presione el botón **+** (arriba a la derecha) › **New repository**.
4. En **Repository name** escriba `access-control-hub`. Marque **Private**. Presione **Create repository**.
5. En la página que aparece, haga clic en el enlace **uploading an existing file**.
6. Abra la carpeta **access-control-hub** en su computadora y **seleccione todo lo que hay adentro** (Ctrl + A). Arrástrelo a la página de GitHub.
   - Debe ver subir carpetas como `src`, `public`, `db` y archivos como `package.json` y `render.yaml`.
7. Espere a que termine de cargar y presione el botón verde **Commit changes**.

## Parte 2. Publicarlo con Render (10 minutos)

Render es el servicio que mantiene el sistema encendido en internet.

1. Entre a **render.com** y presione **Get Started**. Elija **GitHub** para entrar con la cuenta que acaba de crear y acepte los permisos.
2. En el panel de Render presione **New +** › **Blueprint**.
3. Elija su repositorio **access-control-hub** (si no aparece, presione **Configure account** y dé acceso a ese repositorio).
4. Render leerá la configuración sola. Presione **Apply** (o **Deploy Blueprint**).
5. Agregue su tarjeta cuando se lo pida.
6. Espere de 3 a 5 minutos. Cuando el servicio diga **Live** (en verde), haga clic en su dirección: `https://access-control-hub-xxxx.onrender.com`.

## Parte 3. Primer ingreso (2 minutos)

1. Abra la dirección. Aparecerá la pantalla **Primer uso**.
2. Escriba el nombre de su empresa, su nombre, su correo y una contraseña. Presione **Crear y entrar**. **Hágalo en cuanto el sitio esté listo**: esta pantalla solo aparece una vez y la primera persona que la llene será el superadministrador.
3. ¡Listo! Ya está dentro del sistema completo.

## Direcciones para su personal

| Quién | Dirección |
|---|---|
| Usted y su equipo | `https://SU-DIRECCION.onrender.com` |
| Kiosco checador (tableta de recepción) | `https://SU-DIRECCION.onrender.com/kiosco` |

Para el kiosco: en **Configuración › Dispositivos** registre un dispositivo tipo *Kiosco checador*, marque *Autorizado como reloj checador*, copie la llave y péguela la primera vez que abra `/kiosco` en la tableta.

## Si algo sale mal

- **El servicio no dice Live:** en Render abra el servicio › **Logs** y mande una captura.
- **No aparece "Primer uso":** ya alguien creó el superadministrador. Si no fue usted, en Render borre el servicio y vuelva a hacer la Parte 2.
- **Respaldos:** dentro del sistema, en **Configuración › Respaldos**, descargue una copia de vez en cuando.
