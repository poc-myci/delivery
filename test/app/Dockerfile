FROM busybox:1.37
COPY health /www/health
USER 1000
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
