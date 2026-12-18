-- Starting data: the 8 branches at launch and the departments seen in the eSSL reports.
-- Safe to run more than once.

insert into public.branches (code, name, brand, kind, state, legal_entity) values
  ('FIT7-SRE', 'FIT7 Saharanpur',              'FIT7',     'fitness_club',   'Uttar Pradesh', 'FIT7 Global Ventures Pvt Ltd'),
  ('FIT7-YNR', 'FIT7 Yamunanagar',             'FIT7',     'fitness_club',   'Haryana',       'FIT7 Global Ventures Pvt Ltd'),
  ('FIT7-HDW', 'FIT7 Haridwar',                'FIT7',     'fitness_club',   'Uttarakhand',   'FIT7 Global Ventures Pvt Ltd'),
  ('ICN-KNL',  'ICONIC Luxury Gyms, Karnal',   'ICONIC',   'fitness_club',   'Haryana',       'ICONIC Luxury Gym Pvt Ltd'),
  ('ICN-DDN',  'ICONIC Luxury Gyms, Dehradun', 'ICONIC',   'fitness_club',   'Uttarakhand',   'ICONIC Luxury Gym Pvt Ltd'),
  ('EHS',      'Eternity Health Studios',      'Eternity', 'fitness_club',   'Uttarakhand',   null),
  ('HSC',      'Haridwar Sports Complex',      'HSC',      'sports_complex', 'Uttarakhand',   null),
  ('RSC',      'Roorkee Sports Complex',       'RSC',      'sports_complex', 'Uttarakhand',   null)
on conflict (code) do nothing;

insert into public.departments (name) values
  ('Admin'), ('Sales'), ('Security'), ('Training'), ('Housekeeping'), ('Front Desk')
on conflict (name) do nothing;
