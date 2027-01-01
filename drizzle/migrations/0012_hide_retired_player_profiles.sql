DROP POLICY IF EXISTS "participants public read" ON public.participants;
CREATE POLICY "participants public read" ON public.participants FOR SELECT USING (active);