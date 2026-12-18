-- Las fechas "de hoy" deben ser de Colombia, no UTC: después de las 7 p. m. UTC ya es mañana.
-- current_date respeta la zona de la sesión; se fija en las funciones que la usan.
alter function public.cuenta_propia() set timezone = 'America/Bogota';
alter function public.cierres_dueno(date, uuid) set timezone = 'America/Bogota';
alter function public.lo_que_debo() set timezone = 'America/Bogota';
alter function public.marcar_fe_recibida(uuid, text) set timezone = 'America/Bogota';
