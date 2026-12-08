"""Web arka ucu — CLI'ın yaptığını yerel bir ön yüze HTTP üzerinden açar.

Çalıştırma: `uvicorn api.main:app --reload --port 8000`

Bu paket mevcut modülleri (engine, store, scoring, adapters, templates) yalnızca
kullanır; hiçbirini değiştirmez. Run Store aynı SQLite dosyasıdır, bu yüzden
CLI ile başlatılan koşular API'de, API ile başlatılanlar CLI raporlarında görünür.
"""

from api.main import app, create_app

__all__ = ["app", "create_app"]
