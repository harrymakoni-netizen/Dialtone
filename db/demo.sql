-- Invented businesses. They have no owner and no phone, so they can only be played.
insert into businesses (slug, name, trade, area, services, call_hours, state, is_demo) values
  ('demo-welding-mbare', 'Demo Welding Mbare', 'Welder', 'Mbare, Harare', '{"Sliding gates","Burglar bars","Window frames"}', '{"days":[1,2,3,4,5,6],"start":"08:00","end":"17:00"}', 'listed', true),
  ('demo-tailoring-glen-view', 'Demo Tailoring Glen View', 'Tailor', 'Glen View, Harare', '{"School uniforms","Alterations"}', '{"days":[1,2,3,4,5],"start":"09:00","end":"16:30"}', 'listed', true),
  ('demo-tiling-highfield', 'Demo Tiling Highfield', 'Tiler', 'Highfield, Harare', '{"Floor tiling","Bathroom walls"}', '{"days":[1,2,3,4,5,6],"start":"07:30","end":"17:00"}', 'listed', true)
on conflict (slug) do nothing;
