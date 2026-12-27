# Local account consistency check

Use synthetic fixtures only. From the repository root with Node 24, run

```sh
node tools/backups/check-account-data.mjs fixture.sql.gz keys.json
node tools/backups/check-account-data.mjs fixture.sql
node --test tools/backups/test/check-account-data.test.mjs
```

The first input is a Run backup Worker dump from dumpDatabase. Use plain
SQL, gzip with a .gz suffix, or - for plain stdin. The checker reads literal
rows in that format without executing SQL. It has no remote client. It does
not authenticate the archive or validate arbitrary SQLite scripts.

The optional second file is a JSON array of distinct original R2 keys.
Strip any backup prefix first. For example

```json
["u/usr_a/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]
```

Use a complete inventory for the same snapshot. Backup buckets can retain
deleted objects. Compare both directions by user, digest and upload token.
Key presence alone cannot verify object bytes. Without a manifest,
`objectsChecked` is false. Project metadata checks still run.

Exit 0 means no findings in the checked scope. Exit 1 means findings.
Exit 2 means the input could not be checked. JSON findings identify a
one-based row in dump order within a table, or an object path. Keep output
local. A cross-account finding means the expected parent is absent locally
and a matching identity exists under another user. It is a candidate for
review. IDs and hashes can repeat legitimately across accounts. No dump
can prove original ownership when every link is internally consistent.

The checker follows all record heads and revision parents. Active project
heads require setup and job records, linked files, images and covers.
Bundled tools and materials need no stored row. Historical or archived
projects can release files. Deleted files can leave audit events behind.
Pending and deleting files are flagged for review. Quota includes all
revisions and all file rows, including unsettled ones.
