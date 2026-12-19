# The Linux clean room that `scripts/cleanroom --linux` builds as the image commons-cleanroom:
# what a member's machine has, git, gh, sh and curl, and no Node or Python. Claude Code comes from
# its native installer, which needs neither. Remove the image with: docker image rm commons-cleanroom
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends git gh curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Claude Code's native installer, into a folder any user can run it from; it never updates itself.
ENV HOME=/opt/claude-home
RUN curl -fsSL https://claude.ai/install.sh | bash \
 && chmod -R a+rX /opt/claude-home
ENV PATH=/opt/claude-home/.local/bin:$PATH \
    DISABLE_AUTOUPDATER=1

# The image fails to build if a member's tools are missing or a tool a member lacks is present.
RUN command -v git && command -v gh && command -v sh && command -v curl && command -v claude \
 && ! command -v node && ! command -v nodejs && ! command -v npm && ! command -v npx \
 && ! command -v python && ! command -v python3
