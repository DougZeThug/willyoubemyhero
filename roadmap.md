# Selected security fixes

- [x] Restrict event-admin code reads and reissues to their roster.
- [x] Prevent an event admin changing an existing off-event player's nickname.
- [x] Remove private claim information from the public claim picker.
- [x] Check replaced player codes on every member/actor access.
- [x] Hide retired, off-roster profiles from direct public reads.
- [x] File only recorded cards on claim; list the rest for the commissioner.
- [x] Require an admin account to move or restore a collection.
- [x] Check current ownership on every secret art download.
- [ ] Publish so the admin and art-link changes reach the live site.

# Homepage LCP

- [x] Measure visitor LCP and identify the delayed homepage redirect and pack image.
- [x] Redirect before rendering, seed public roster reads and discover the first pack image in the initial document.
- [x] Verify navigation, image loading, type checks and focused regression tests.
- [x] Run the final app checks and review the saved changes (6,241 app tests; 37 migration checks).
