FROM docker.io/library/python:3.14-alpine
WORKDIR /app
COPY server.py ./
COPY dlwp ./dlwp
COPY public ./public
VOLUME /app/data
EXPOSE 8000
CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8000"]
