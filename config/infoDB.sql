SELECT `ndx`, `name`, `score`, `created`
FROM `rg_bz_hallOfFame`
ORDER BY `ndx` DESC
LIMIT :limit
