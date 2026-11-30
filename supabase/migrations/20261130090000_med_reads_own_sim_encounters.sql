-- sim_role is the caller's role in the current round, so a med student rotated to patient actor
-- could no longer read the encounter they treated, and its case looked like a regular one.
alter policy "sim_encounters: role-scoped read" on public.simulation_encounters
    using (
        private.can_manage_sim(simulation_id)
        or (
            private.is_sim_participant(simulation_id)
            and private.sim_role(simulation_id) in ('front_desk', 'med', 'observer')
        )
        or (
            (select auth.uid()) in (patient_actor_id, assigned_med_id)
            and private.is_sim_participant(simulation_id)
        )
    );
