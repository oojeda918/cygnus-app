// Punto de entrada: ingreso con PIN/contraseña y navegación por perfil.
// Regla A5: solo textContent / createElement.
import { cargarCatalogo, olvidarCatalogo } from './app/catalogo';
import { iniciarReintentos, reintentar } from './app/envio';
import { escucharRutas, fijarInicio, ir, pintar, registrar } from './app/rutas';
import { actual, vigilarInactividad } from './app/sesion';
import { pantallaCierre, pantallaConteo, pantallaDinero, pantallaEvidencias, pantallaResultado, pantallaRevisar } from './pantallas/cierre';
import { pantallaCompra } from './pantallas/compra';
import { pantallaMas, pantallaMensajes, pantallaParametros } from './pantallas/dueno/ajustes';
import { pantallaRegistro } from './pantallas/dueno/registro';
import {
  pantallaBolsillos, pantallaCategorias, pantallaClientes, pantallaOrigenes, pantallaPersonas, pantallaProductos, pantallaProveedores,
} from './pantallas/dueno/fichas';
import { pantallaCierresDueno } from './pantallas/dueno/cierres';
import { pantallaCuentas } from './pantallas/dueno/cuentas';
import { pantallaInicioDueno } from './pantallas/dueno/inicio';
import { pantallaFiado } from './pantallas/fiado';
import { pantallaIngreso } from './pantallas/ingreso';
import { pantallaMiCuenta } from './pantallas/micuenta';
import { pantallaGasto, pantallaIncentivo, pantallaIngreso as pantallaIngresoPlata, pantallaPagoTurno, pantallaVale } from './pantallas/movimientos';
import { pantallaAjusteDurante, pantallaCorreccion, pantallaStock, pantallaTurno } from './pantallas/turno';

const app = document.getElementById('app')!;

// Administradora
registrar('turno', pantallaTurno, 'turno');
registrar('gasto', pantallaGasto, 'turno');
registrar('compra', pantallaCompra, 'turno');
registrar('pago-turno', pantallaPagoTurno, 'turno');
registrar('vale', pantallaVale, 'turno');
registrar('incentivo', pantallaIncentivo, 'turno');
registrar('ingreso', pantallaIngresoPlata, 'turno');
registrar('fiado', pantallaFiado, 'turno');
registrar('ajuste', pantallaAjusteDurante, 'turno');
registrar('correccion', pantallaCorreccion, 'turno');
registrar('stock', pantallaStock, 'turno');
registrar('cierre', pantallaCierre, 'cierre');
registrar('cierre-evidencias', pantallaEvidencias, 'cierre');
registrar('cierre-conteo', pantallaConteo, 'cierre');
registrar('cierre-dinero', pantallaDinero, 'cierre');
registrar('cierre-revisar', pantallaRevisar, 'cierre');
registrar('resultado', pantallaResultado, 'cierre');
registrar('micuenta', pantallaMiCuenta, 'micuenta');
// Dueño
registrar('inicio', pantallaInicioDueno, 'inicio');
registrar('registro', pantallaRegistro, 'inicio');
registrar('cierres', pantallaCierresDueno, 'cierres');
registrar('cuentas', pantallaCuentas, 'cuentas');
registrar('mas', pantallaMas, 'mas');
registrar('config-personas', pantallaPersonas, 'mas');
registrar('config-productos', pantallaProductos, 'mas');
registrar('config-categorias', pantallaCategorias, 'mas');
registrar('config-bolsillos', pantallaBolsillos, 'mas');
registrar('config-proveedores', pantallaProveedores, 'mas');
registrar('config-clientes', pantallaClientes, 'mas');
registrar('config-origenes', pantallaOrigenes, 'mas');
registrar('config-parametros', pantallaParametros, 'mas');
registrar('config-mensajes', pantallaMensajes, 'mas');

async function alEntrar() {
  const yo = actual()!;
  app.replaceChildren();
  await cargarCatalogo();
  fijarInicio(yo.perfil === 'dueno' ? 'inicio' : 'turno');
  void reintentar();
  if (!location.hash || location.hash === '#/') ir(yo.perfil === 'dueno' ? 'inicio' : 'turno');
  else await pintar();
}

function mostrarIngreso(forzarClave = false) {
  olvidarCatalogo();
  pantallaIngreso(app, () => void alEntrar().catch(() => mostrarIngreso(true)), forzarClave);
}

escucharRutas();
window.addEventListener('hashchange', () => { if (!actual()) mostrarIngreso(); }, { capture: true });
vigilarInactividad(() => mostrarIngreso());
iniciarReintentos();
mostrarIngreso();
