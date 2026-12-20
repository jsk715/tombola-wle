-- Suppression du ticket d'essai (paiement sandbox du 20/12) et remise à zéro de la numérotation.
DELETE FROM participants WHERE phone = '0197000000' AND name = 'Test Sandbox';
DELETE FROM rate_limits;
ALTER SEQUENCE ticket_seq RESTART WITH 1;
