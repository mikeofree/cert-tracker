# This Dockerfile exists mainly for documentation / one-off builds.
# Day-to-day, prefer docker-compose.yml, which mounts app.py + static/
# straight into the official python:slim image — no image build, no
# custom layers, nothing but the base image to patch.
FROM python:3.13-slim

WORKDIR /app
COPY app.py .
COPY static/ ./static/

# stdlib only — nothing to pip install
EXPOSE 8420
CMD ["python3", "app.py"]
