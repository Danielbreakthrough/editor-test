import config
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from errors import ApiError
from routes.editor import router as editor_router
from routes.business import router as business_router
import database

app = FastAPI(title="DocNaija PDF Editor", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(editor_router)
app.include_router(business_router)


@app.on_event("startup")
def initialize_account_storage():
    database.initialize_database()


@app.exception_handler(ApiError)
async def handle_api_error(_, error: ApiError):
    return JSONResponse(status_code=error.status_code, content={"detail": error.message})


@app.get("/health")
def health():
    return {"status": "ok", "editor": True, "max_upload_mb": config.MAX_UPLOAD_MB}
