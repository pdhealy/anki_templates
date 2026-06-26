# Git Commands

## Staging

```sh
git add <file> [<file>...]
```
Stage specific files for commit.

```sh
git add -A
```
Stage all tracked modifications, deletions, and new files in the repository.

```sh
git add -f <file> [<file>...]
```
Force-stage ignored files when they intentionally need to be committed.

## Committing

```sh
git commit -m "$(cat <<'EOF'
<message>
EOF
)"
```
Create a commit with a multi-line message using a heredoc (avoids quoting issues).

## Inspecting changes

```sh
git diff --staged --stat
```
Show a summary of staged changes (files changed, insertions, deletions).

```sh
git --no-pager diff --check
```
Check the current diff for whitespace errors and patch formatting problems.

```sh
git --no-pager diff --stat -- <file> [<file>...]
```
Show a summary of unstaged changes for specific files without opening a pager.

```sh
git --no-pager diff --stat
```
Show a summary of unstaged changes across the working tree without opening a pager.

```sh
git --no-pager diff -- <file> [<file>...]
```
Show unstaged diffs for specific files without opening a pager.

```sh
git --no-pager status --short
```
Show a compact working tree summary without opening a pager.

```sh
git --no-pager status --short --branch
```
Show the current branch together with a compact working tree summary.

```sh
git --no-pager log --oneline --decorate --graph --max-count=<n> --all
```
Show a compact branch graph with decorated commit labels across all refs.

```sh
git branch --show-current
```
Print the name of the current branch.

```sh
git --no-pager show HEAD:"<path>"
```
Show the version of a tracked file from `HEAD`, even if it has been deleted locally.

## Branching

```sh
git checkout -b <branch>
```
Create a new branch and switch to it immediately.

```sh
git checkout <branch>
```
Switch to an existing branch.

```sh
git merge --ff-only <branch>
```
Fast-forward the current branch to another branch, failing if a merge commit would be required.

```sh
git branch -d <branch>
```
Delete a local branch that has already been fully merged.

## Tagging

```sh
git tag -a <tag> -m "<message>"
```
Create an annotated tag on the current commit with a descriptive note.

```sh
git --no-pager tag --list --sort=-creatordate | head -n <n>
```
List the most recently created tags first and show only the top results.
