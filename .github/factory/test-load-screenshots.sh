#!/usr/bin/env bash
# Checks which files from a CI run's browser-tests artifact reach the reviewer (ADR-0066): only
# plainly named PNGs at screenshots/<project>/, capped per project, in all and in size, with the
# pull request's own screenshots first. Also checks which names preferred-screenshots.sh finds.
# Run from anywhere: .github/factory/test-load-screenshots.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

art="$work/artifact"
mkdir -p "$art/screenshots/desktop" "$art/screenshots/phone/deeper" "$art/screenshots/odd project" "$art/report/data"
printf png >"$art/screenshots/desktop/sign-in-corporate-light.png"
printf png >"$art/screenshots/phone/sign-in-fantasy-dark.png"
printf png >"$art/screenshots/phone/deeper/nested.png"
printf png >"$art/screenshots/phone/has space.png"
printf png >"$art/screenshots/phone/..png"
printf txt >"$art/screenshots/phone/notes.txt"
printf png >"$art/screenshots/odd project/a.png"
printf png >"$art/screenshots/loose.png"
printf html >"$art/report/index.html"
printf png >"$art/report/data/abc.png"
ln -s /etc/passwd "$art/screenshots/desktop/link.png"
head -c 2000 /dev/zero >"$art/screenshots/desktop/huge.png"

out=$(MAX_BYTES=1000 "$here/load-screenshots.sh" "$art" "$work/dest" 2>&1)
got=$(cd "$work/dest" && find . -print | sort | tr '\n' ' ')
expect "copies only plain PNGs at screenshots/<project>/" ". ./desktop ./desktop/sign-in-corporate-light.png ./phone ./phone/sign-in-fantasy-dark.png " "$got"
expect_in "counts what it copied" "$out" "2 screenshots."
expect_in "warns about what it skipped" "$out" "::warning::Skipped"

out=$(MAX_FILES=1 "$here/load-screenshots.sh" "$art" "$work/capped" 2>&1)
expect "stops at the file cap" 1 "$(find "$work/capped" -name '*.png' | wc -l | tr -d ' ')"
expect_in "warns at the cap" "$out" "::warning::"

# More desktop screenshots than the cap: phone's still get their share (retro #422).
many="$work/many"
mkdir -p "$many/screenshots/desktop" "$many/screenshots/phone"
for i in 01 02 03 04 05 06; do printf png >"$many/screenshots/desktop/a-$i.png"; done
for i in 01 02 03; do printf png >"$many/screenshots/phone/b-$i.png"; done
out=$(MAX_FILES=4 MAX_FILES_PER_PROJECT=2 "$here/load-screenshots.sh" "$many" "$work/shared" 2>&1)
got=$(cd "$work/shared" && find . -type f | sort | tr '\n' ' ')
expect "each project gets its share of the cap" "./desktop/a-01.png ./desktop/a-02.png ./phone/b-01.png ./phone/b-02.png " "$got"
expect_in "warns past the per-project cap" "$out" "::warning::"

# The pull request's screenshots come first in every project, even when they sort last; a
# preferred line that isn't a plain name, or names a link, is ignored.
printf png >"$many/screenshots/desktop/z-new-fantasy-light.png"
printf png >"$many/screenshots/phone/z-new-fantasy-light.png"
printf png >"$many/screenshots/phone/z-new-corporate-dark.png"
printf 'secret' >"$work/outside.png"
ln -s "$work/outside.png" "$many/screenshots/desktop/z-link.png"
printf 'z-new-fantasy-light.png\nz-new-corporate-dark.png\n../../outside.png\nz-link.png\nbad name.png\nmissing.png' >"$work/preferred"
out=$(MAX_FILES_PER_PROJECT=2 "$here/load-screenshots.sh" "$many" "$work/preferred-dest" "$work/preferred" 2>&1)
got=$(cd "$work/preferred-dest" && find . -type f | sort | tr '\n' ' ')
expect "copies the preferred screenshots first, for every project" "./desktop/a-01.png ./desktop/z-new-fantasy-light.png ./phone/z-new-corporate-dark.png ./phone/z-new-fantasy-light.png " "$got"

# The checks still hold with a preferred names file that names the odd files.
printf 'sign-in-corporate-light.png\nlink.png\nhuge.png\nhas space.png\n..png\nnested.png\n' >"$work/odd-preferred"
MAX_BYTES=1000 "$here/load-screenshots.sh" "$art" "$work/odd-dest" "$work/odd-preferred" >/dev/null 2>&1
got=$(cd "$work/odd-dest" && find . -print | sort | tr '\n' ' ')
expect "preferring odd files copies none of them" ". ./desktop ./desktop/sign-in-corporate-light.png ./phone ./phone/sign-in-fantasy-dark.png " "$got"

# preferred-screenshots.sh: names from the specs the pull request changed.
pr="$work/pr"
mkdir -p "$pr/apps/web/e2e" "$pr/apps/web/src"
cat >"$pr/apps/web/e2e/fork.spec.ts" <<'SPEC'
  await screenshotThemes(page, testInfo, 'fork-open');
  await checkLooks(page, testInfo, 'fork-checked', openDialog);
  await screenshotThemes(
    page,
    testInfo,
    'fork-wrapped-call',
  );
  await screenshotThemes(page, testInfo, 'bad name');
  await screenshotThemes(page, testInfo, 'fork-reopened', openDialog);
  await screenshotThemes(page, testInfo, 'fork-reopened-inline', async () => {
    await openDialog();
  });
SPEC
printf "await screenshotThemes(page, testInfo, 'unchanged');" >"$pr/apps/web/e2e/other.spec.ts"
printf "await screenshotThemes(page, testInfo, 'not-a-spec');" >"$pr/apps/web/src/app.ts"
ln -s "$pr/apps/web/e2e/other.spec.ts" "$pr/apps/web/e2e/link.spec.ts"
got=$(printf 'apps/web/e2e/fork.spec.ts\napps/web/src/app.ts\napps/web/e2e/link.spec.ts\napps/web/e2e/gone.spec.ts\napps/web/e2e/../e2e/other.spec.ts' |
  "$here/preferred-screenshots.sh" "$pr" | tr '\n' ' ')
expect "names the changed specs' screenshots, each Theme and Mode, a menu reopened or not" \
  "fork-checked-fantasy-light.png fork-checked-corporate-dark.png fork-open-fantasy-light.png fork-open-corporate-dark.png fork-reopened-fantasy-light.png fork-reopened-corporate-dark.png fork-reopened-inline-fantasy-light.png fork-reopened-inline-corporate-dark.png fork-wrapped-call-fantasy-light.png fork-wrapped-call-corporate-dark.png fork-checked-corporate-light.png fork-checked-fantasy-dark.png fork-open-corporate-light.png fork-open-fantasy-dark.png fork-reopened-corporate-light.png fork-reopened-fantasy-dark.png fork-reopened-inline-corporate-light.png fork-reopened-inline-fantasy-dark.png fork-wrapped-call-corporate-light.png fork-wrapped-call-fantasy-dark.png " "$got"

mkdir -p "$work/empty"
status=0
out=$("$here/load-screenshots.sh" "$work/empty" "$work/none" 2>&1) || status=$?
expect "no screenshots doesn't fail the review" 0 "$status"
[ -d "$work/none" ] || fail "makes the destination even when there's nothing to copy"
expect_in "says there were none" "$out" "No screenshots"

finish "All screenshot loading checks passed"
