-- Designations belong to a department, so the same title (e.g. "Manager") can exist in several
-- departments. Unique per department instead of globally; "no department" counts as one group.
alter table public.designations drop constraint if exists designations_name_key;
alter table public.designations
  add constraint designations_department_name_key unique nulls not distinct (department_id, name);
