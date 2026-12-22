#!/usr/bin/env bash
# Publish the site built by nightly_dashboard.py to the gh-pages branch.
# Usage: scripts/publish_dashboard.sh [REPO_URL]
#
# Only files in data/nightly/site/ are added or replaced. Anything else on the branch
# (the project video, .nojekyll) is left alone. It never force-pushes and never touches main.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=${1:-git@github.com:Pragyan-dev/wmata-tides-quality.git}
SITE=data/nightly/site

for f in index.html dashboard.js snapshot.js; do
  [[ -s $SITE/$f ]] || { echo "$SITE/$f is missing or empty, nothing published"; exit 1; }
done
DAY=$(grep -oE '"day":\{"date":"[0-9-]{10}"' "$SITE/snapshot.js" | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}') ||
  { echo "the site has no service date, nothing published"; exit 1; }

# systemd gives the service its own private /tmp, which is removed when it finishes.
BRANCH_COPY=$(mktemp -d)
git clone -q --depth 1 --branch gh-pages "$REPO" "$BRANCH_COPY"
cp -R "$SITE"/. "$BRANCH_COPY"/
cd "$BRANCH_COPY"
git add -A
if git diff --cached --quiet; then
  echo "$DAY is already published"
  exit 0
fi
git -c user.name="Pragyan" -c user.email="83607642+Pragyan-dev@users.noreply.github.com" \
  commit -q -m "Update dashboard data for $DAY"
git push -q origin HEAD:gh-pages
echo "published $DAY"
