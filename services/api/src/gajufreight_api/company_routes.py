"""Who the companies are, so screens can show names instead of addresses."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from gajufreight_api.api_docs import refusals
from gajufreight_api.companies import Companies, Company

router = APIRouter(tags=["companies"])


def get_companies(request: Request) -> Companies:
    """Return the app's companies."""
    companies: Companies = request.app.state.companies
    return companies


@router.get(
    "/companies", responses=refusals({503: "`DATABASE_UNAVAILABLE`: try again shortly"})
)
def list_companies(
    companies: Annotated[Companies, Depends(get_companies)],
) -> list[Company]:
    """List every company, by name."""
    return companies.all()
