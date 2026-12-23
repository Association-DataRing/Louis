# syntax=docker/dockerfile:1.7
# Bac à sable d'exécution de code (outil run_code). Le conteneur ne reçoit ni
# clé, ni réseau, ni accès aux données : voir docs/security/sandbox.md.
#
# Build : docker build -t louis-sandbox sandbox
# Tests : sandbox/test.sh
FROM python:3.13-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends libseccomp2 fonts-liberation \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /tmp/
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt \
 && pip uninstall -y pip \
 && rm /tmp/requirements.txt \
 # Index des polices de matplotlib, sinon reconstruit à chaque exécution.
 && MPLCONFIGDIR=/opt/sandbox/mpl python -c "import matplotlib.font_manager" \
 # Aucun binaire setuid/setgid.
 && find / -xdev -type f -perm /6000 -exec chmod a-s {} +

COPY sandbox.py /opt/sandbox/

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["python", "-I", "/opt/sandbox/sandbox.py", "health"]

CMD ["python", "-I", "/opt/sandbox/sandbox.py", "serve"]
