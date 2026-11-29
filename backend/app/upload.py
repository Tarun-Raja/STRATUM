"""Bound the multipart stream, including requests without Content-Length."""

from fastapi import Request
from python_multipart.exceptions import MultipartParseError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .errors import ApiError

MULTIPART_OVERHEAD = 64 * 1024


class UploadTooLarge(MultiPartException):
    pass


class CsvMultipart(MultiPartParser):
    complete = False

    def __init__(self, headers, stream, file_limit: int):
        super().__init__(headers, stream, max_files=1, max_fields=0)
        self.file_limit = file_limit
        self.file_bytes = 0

    def on_part_data(self, data, start, end):
        if self._current_part.file is not None:
            self.file_bytes += end - start
            if self.file_bytes > self.file_limit:
                raise UploadTooLarge("CSV exceeds the configured file limit")
        super().on_part_data(data, start, end)

    def on_end(self):
        self.complete = True

    def close_files(self):
        # Also close unfinished parts on parser errors or client cancellation.
        for file in self._files_to_close_on_error:
            file.close()


async def read_csv_upload(request: Request, limit: int) -> bytes:
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "multipart/form-data":
        raise ApiError(422, "invalid_upload", "Expected a multipart file field named file")

    async def bounded_stream():
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > limit + MULTIPART_OVERHEAD:
                raise UploadTooLarge("Multipart request exceeds the configured limit")
            yield chunk

    parser = CsvMultipart(request.headers, bounded_stream(), limit)
    try:
        form = await parser.parse()
        upload = form.get("file")
        if not parser.complete or not isinstance(upload, UploadFile):
            raise ApiError(422, "invalid_upload", "Expected a complete multipart file field named file")
        if upload.size is not None and upload.size > limit:
            raise UploadTooLarge("CSV exceeds the configured file limit")
        data = await upload.read(limit + 1)
        if len(data) > limit:
            raise UploadTooLarge("CSV exceeds the configured file limit")
        return data
    except UploadTooLarge:
        message = "Upload exceeds the configured size limit"
        raise ApiError(413, "file_too_large", message, details={
            "errors": [{"row": None, "column": None, "code": "file_too_large", "message": message}],
            "truncated": False,
        }) from None
    except (MultiPartException, MultipartParseError, ValueError):
        raise ApiError(422, "invalid_upload", "Malformed multipart file upload") from None
    finally:
        parser.close_files()
