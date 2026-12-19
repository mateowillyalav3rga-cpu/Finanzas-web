-- ============================================================================
-- FABIO FINANZAS — ACTUALIZACIÓN DE ESQUEMA SUPABASE / POSTGRESQL
-- Ejecutar una sola vez en el SQL Editor de Supabase
-- ============================================================================

-- 1. Crear categoría exclusiva "Uber Pass" (idempotente)
INSERT INTO public.categorias (nombre, tipo, es_operativo_vehiculo, es_gasto_hormiga)
SELECT 'Uber Pass', 'GASTO', true, false
WHERE NOT EXISTS (
    SELECT 1 FROM public.categorias WHERE lower(trim(nombre)) = 'uber pass'
);

-- (Opcional) Reasignar cobros anteriores de Uber Pass a la nueva categoría
UPDATE public.transacciones
SET id_categoria = (
    SELECT id_categoria FROM public.categorias WHERE lower(trim(nombre)) = 'uber pass' LIMIT 1
)
WHERE tipo_movimiento = 'GASTO'
  AND lower(descripcion) LIKE '%uber pass%'
  AND EXISTS (
      SELECT 1 FROM public.categorias WHERE lower(trim(nombre)) = 'uber pass'
  );

-- 2. Crear tabla de Moto / Repuestos e historial de cambios
CREATE TABLE IF NOT EXISTS public.repuestos_moto (
    id_repuesto bigserial PRIMARY KEY,
    nombre character varying(120) NOT NULL,
    km_instalacion integer NOT NULL CHECK (km_instalacion >= 0),
    km_cambio integer NULL CHECK (km_cambio IS NULL OR km_cambio >= km_instalacion),
    costo_repuesto numeric(12,2) NOT NULL DEFAULT 0 CHECK (costo_repuesto >= 0),
    mano_obra numeric(12,2) NOT NULL DEFAULT 0 CHECK (mano_obra >= 0),
    fecha_instalacion date NOT NULL DEFAULT CURRENT_DATE,
    fecha_cambio date NULL,
    estado character varying(15) NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO', 'CAMBIADO')),
    notas text NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);

-- 3. Habilitar RLS y política de acceso acorde al proyecto
ALTER TABLE public.repuestos_moto ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS allow_anon_all_repuestos_moto ON public.repuestos_moto;
CREATE POLICY allow_anon_all_repuestos_moto
    ON public.repuestos_moto
    FOR ALL
    TO anon, public
    USING (true)
    WITH CHECK (true);

-- 4. Índice útil para consultas ordenadas por estado y fecha
CREATE INDEX IF NOT EXISTS idx_repuestos_moto_estado_fecha
    ON public.repuestos_moto (estado, fecha_instalacion DESC);
