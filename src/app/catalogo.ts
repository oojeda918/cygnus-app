// Catálogos del negocio (los lee cada persona según sus reglas). Se cargan al entrar y se refrescan al volver.
import { conexion } from '../datos/cliente';
import { exigirYo } from './sesion';

export interface Producto { id: string; nombre: string; categoria_id: string; activo: boolean }
export interface CategoriaProducto { id: string; nombre: string; orden: number; activa: boolean }
export interface Precio { id: string; producto_id: string; sede_id: string; precio: number; activo_en_sede: boolean; favorito: boolean; orden: number }
export interface Bolsillo { id: string; sede_id: string | null; nombre: string; orden: number; activo: boolean; es_efectivo: boolean }
export interface GrupoSalida { id: string; nombre: string; orden: number; archivado: boolean }
export interface CategoriaSalida { id: string; grupo_id: string; nombre: string; rol_sistema: string | null; exige_concepto: boolean; archivada: boolean }
export interface Persona { id: string; nombre: string; perfil: string; sede_id: string | null; usuario: string | null; valor_turno: number | null; activa: boolean; debe_cambiar_clave: boolean; celular: string | null }
export interface Proveedor { id: string; nombre: string; celular: string | null; dias_credito: number; activo: boolean; nit: string | null }
export interface Cliente { id: string; nombre: string; celular: string | null; cupo: number | null; activo: boolean; plazo_dias: number | null }
export interface CategoriaIngreso { id: string; nombre: string; orden: number; exige_concepto: boolean; archivada: boolean }
export interface Presentacion { id: string; producto_id: string; nombre: string; unidades: number; activa: boolean; estado: string }
export interface Sede { id: string; nombre: string; activa: boolean }
export interface Parametro { clave: string; sede_id: string | null; valor: unknown }

export interface Catalogo {
  sedes: Sede[]; productos: Producto[]; categoriasProducto: CategoriaProducto[]; precios: Precio[]; bolsillos: Bolsillo[];
  grupos: GrupoSalida[]; categoriasSalida: CategoriaSalida[]; personas: Persona[]; proveedores: Proveedor[];
  clientes: Cliente[]; presentaciones: Presentacion[]; parametros: Parametro[]; categoriasIngreso: CategoriaIngreso[];
}

let cat: Catalogo | null = null;

async function leer<T>(tabla: string, columnas = '*', orden?: string): Promise<T[]> {
  let q = conexion().from(tabla).select(columnas);
  if (orden) q = q.order(orden);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as T[];
}

export async function cargarCatalogo(): Promise<Catalogo> {
  const [sedes, productos, categoriasProducto, precios, bolsillos, grupos, categoriasSalida, personas, proveedores, clientes, presentaciones, parametros, categoriasIngreso] =
    await Promise.all([
      leer<Sede>('sedes', 'id,nombre,activa', 'nombre'),
      leer<Producto>('productos', 'id,nombre,categoria_id,activo', 'nombre'),
      leer<CategoriaProducto>('categorias_producto', 'id,nombre,orden,activa', 'orden'),
      leer<Precio>('precios_sede', 'id,producto_id,sede_id,precio,activo_en_sede,favorito,orden'),
      leer<Bolsillo>('bolsillos', 'id,sede_id,nombre,orden,activo,es_efectivo', 'orden'),
      leer<GrupoSalida>('grupos_salida', 'id,nombre,orden,archivado', 'orden'),
      leer<CategoriaSalida>('categorias_salida', 'id,grupo_id,nombre,rol_sistema,exige_concepto,archivada', 'nombre'),
      leer<Persona>('personas', 'id,nombre,perfil,sede_id,usuario,valor_turno,activa,debe_cambiar_clave,celular', 'nombre'),
      leer<Proveedor>('proveedores', 'id,nombre,celular,dias_credito,activo,nit', 'nombre'),
      leer<Cliente>('clientes', 'id,nombre,celular,cupo,activo,plazo_dias', 'nombre'),
      leer<Presentacion>('presentaciones', 'id,producto_id,nombre,unidades,activa,estado', 'unidades'),
      leer<Parametro>('parametros', 'clave,sede_id,valor'),
      leer<CategoriaIngreso>('categorias_ingreso', 'id,nombre,orden,exige_concepto,archivada', 'orden'),
    ]);
  cat = { sedes, productos, categoriasProducto, precios, bolsillos, grupos, categoriasSalida, personas, proveedores, clientes, presentaciones, parametros, categoriasIngreso };
  return cat;
}

export function catalogo(): Catalogo {
  if (!cat) throw new Error('Catálogo sin cargar');
  return cat;
}
export const olvidarCatalogo = () => { cat = null; };

// Sede con la que se trabaja: la de la administradora; el dueño la elige
let sedeElegida: string | null = null;
export function sedeActiva(): string {
  const yo = exigirYo();
  if (yo.perfil !== 'dueno') return yo.sede!;
  return sedeElegida ?? catalogo().sedes.find((s) => s.activa)?.id ?? '';
}
export function elegirSede(id: string) { sedeElegida = id; }
export const nombreSede = (id: string) => catalogo().sedes.find((s) => s.id === id)?.nombre ?? '';

export function parametro<T>(clave: string, defecto: T, sede = sedeActiva()): T {
  const ps = catalogo().parametros.filter((p) => p.clave === clave);
  const v = ps.find((p) => p.sede_id === sede) ?? ps.find((p) => p.sede_id === null);
  return (v?.valor as T) ?? defecto;
}

export const bolsillosSede = (sede = sedeActiva()) => catalogo().bolsillos.filter((b) => b.sede_id === sede && b.activo);
export const bolsillosNegocio = () => catalogo().bolsillos.filter((b) => b.sede_id === null && b.activo);

/** Productos activos en la sede con su precio, ordenados: favoritos, categoría y nombre */
export function productosSede(sede = sedeActiva()) {
  const c = catalogo();
  const cats = new Map(c.categoriasProducto.map((x) => [x.id, x]));
  return c.precios.filter((p) => p.sede_id === sede && p.activo_en_sede)
    .map((p) => ({ ...p, producto: c.productos.find((x) => x.id === p.producto_id)! }))
    .filter((p) => p.producto?.activo)
    .map((p) => ({ id: p.producto_id, nombre: p.producto.nombre, precio: p.precio, favorito: p.favorito,
      categoria: cats.get(p.producto.categoria_id)?.nombre ?? '', ordenCategoria: cats.get(p.producto.categoria_id)?.orden ?? 99 }))
    .sort((a, b) => Number(b.favorito) - Number(a.favorito) || a.ordenCategoria - b.ordenCategoria || a.nombre.localeCompare(b.nombre, 'es'));
}

export const personasSede = (sede = sedeActiva()) => catalogo().personas.filter((p) => p.activa && p.sede_id === sede);
