-- Home page from the dashboard (docs/home-dynamic-plan.md, section 5).

-- Any slide may carry a second, outlined button (the first slide's "Our story" used to be fixed in code).
ALTER TABLE home_slides
  ADD COLUMN second_button_text VARCHAR(60) NULL AFTER link_url,
  ADD COLUMN second_button_url VARCHAR(400) NULL AFTER second_button_text;
