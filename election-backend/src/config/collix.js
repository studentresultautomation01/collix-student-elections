/**
 * The ONLY Collix objects the election app may read: three read-only views (sql/01_collix_views.sql).
 * The database user election_app has no permission on anything else in Collix.
 */
const env = require("./env");
const q = name => `\`${env.collixDb}\`.\`${name}\``;
module.exports = { T: { users: q("ev_users"), students: q("ev_students"), departments: q("ev_departments") } };
