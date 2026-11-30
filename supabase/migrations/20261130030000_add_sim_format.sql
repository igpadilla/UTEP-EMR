-- Simulation format: determines how roles are assigned and rotated.
-- full:               groups of 3 (med + front_desk + patient_actor), 3-round rotation
-- fast_pace:          groups of 2 (med + patient_actor), 2-round swap
-- instructor_patient: groups of 2 (med + front_desk), instructor plays patient, 2-round swap

alter table public.simulations
    add column if not exists sim_format text not null default 'full'
    check (sim_format in ('full', 'fast_pace', 'instructor_patient'));
