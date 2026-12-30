-- "relayed": a person rang a real owner, read out Dialtone's questions and typed the exact answers.
alter table tickets drop constraint tickets_channel_check;
alter table tickets add constraint tickets_channel_check check (channel in ('phone', 'simulated', 'relayed'));
