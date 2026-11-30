import { AppError } from "../utils/apperror.js";

export const requestServiceSelect = {
  categoryId: true,
  subcategoryId: true,
  categoryNameSnapshot: true,
  subcategoryNameSnapshot: true,
  category: { select: { id: true, name: true } },
  subcategory: { select: { id: true, name: true } },
};

export function withServiceDisplay(request) {
  const { category, subcategory, categoryNameSnapshot, subcategoryNameSnapshot } = request;
  return {
    ...request,
    category: category && { ...category, name: categoryNameSnapshot ?? category.name },
    subcategory: subcategory && { ...subcategory, name: subcategoryNameSnapshot ?? subcategory.name },
  };
}

export function marketplaceCatalogError(error) {
  const databaseError = error?.meta?.driverAdapterError?.cause;
  const code = databaseError?.originalCode ?? error?.code;
  if (code === "P4301") return new AppError("Service category not found", 404);
  if (code === "P4302") return new AppError("This service is unavailable. Choose another service.", 409);
  return error;
}
