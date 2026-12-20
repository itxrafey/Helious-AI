import "server-only";
import { randomUUID } from "node:crypto";
import { getShopifyRequestContext } from "@/lib/shopify-context";

type ShopifyProductStatus = "ACTIVE" | "ARCHIVED" | "DRAFT";

type ProductVariant = {
  id: string;
  title: string;
  price: string;
  sku: string | null;
  inventoryQuantity: number;
  inventoryItem: {
    id: string;
  };
};

export type ShopifyProduct = {
  id: string;
  title: string;
  description: string;
  featuredImage: {
    url: string;
    altText: string | null;
  } | null;
  status: ShopifyProductStatus;
  vendor: string;
  productType: string;
  totalInventory: number;
  variants: {
    nodes: ProductVariant[];
  };
};

type ShopifyProductMutationResult = ShopifyProduct & {
  imageUpload?: {
    status: string;
    imageUrl: string | null;
    error?: string;
  };
};

export type ShopifyOrder = {
  id: string;
  name: string;
  createdAt: string;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  totalPriceSet: {
    shopMoney: {
      amount: string;
      currencyCode: string;
    };
  };
  lineItems: {
    edges: Array<{
      node: {
        title: string;
        quantity: number;
      };
    }>;
  };
};

export type ShopifyLowStockVariant = {
  id: string;
  title: string;
  sku: string | null;
  inventoryQuantity: number;
  product: {
    id: string;
    title: string;
  };
};

export type ShopifyStoreOverview = {
  productCount: number;
  totalUnitsInStock: number;
  lowStockVariants: ShopifyLowStockVariant[];
  recentOrders: ShopifyOrder[];
};

type ShopifyGraphQLResponse<T> = {
  data?: T | null;
  errors?: unknown;
};

type ShopifyProductInput = {
  title?: string;
  descriptionHtml?: string;
  vendor?: string;
  productType?: string;
  status?: ShopifyProductStatus;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function redactSecret(message: string, secret: string): string {
  return message.split(secret).join("[redacted]");
}

function formatErrors(errors: unknown, accessToken: string): string | undefined {
  const messages = Array.isArray(errors)
    ? errors.flatMap((error: unknown) =>
        isRecord(error) && typeof error.message === "string"
          ? [error.message]
          : [],
      )
    : typeof errors === "string"
      ? [errors]
      : [];
  const formatted = messages
      .map((message) => redactSecret(message, accessToken))
    .filter(Boolean)
    .join("; ");

  return formatted || undefined;
}

export async function shopifyAdminFetch<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const { shopDomain, accessToken } = getShopifyRequestContext();

  const response = await fetch(
      `https://${shopDomain}/admin/api/2026-04/graphql.json`,
    {
      method: "POST",
      headers: {
        "X-Shopify-Access-Token": accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    },
  );

  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    throw new Error(
      `Shopify Admin API returned an invalid JSON response (HTTP ${response.status}).`,
    );
  }

  if (!isRecord(responseBody)) {
    if (!response.ok) {
      throw new Error(
        `Shopify Admin API request failed with HTTP ${response.status} ${response.statusText}.`,
      );
    }

    throw new Error("Shopify Admin API returned an invalid GraphQL response.");
  }

  const result = responseBody as ShopifyGraphQLResponse<T>;

  const errorDetails = formatErrors(result.errors, accessToken);

  if (!response.ok) {
    throw new Error(
      `Shopify Admin API request failed with HTTP ${response.status} ${response.statusText}${errorDetails ? `: ${errorDetails}` : "."}`,
    );
  }

  if (errorDetails) {
    throw new Error(`Shopify GraphQL error: ${errorDetails}`);
  }

  if (isRecord(result.data)) {
    const userErrorMessages = Object.values(result.data).flatMap((payload) => {
      if (!isRecord(payload)) {
        return [];
      }

      return ["userErrors", "mediaUserErrors"].flatMap((key) =>
        Array.isArray(payload[key])
          ? payload[key].flatMap((userError: unknown) =>
              isRecord(userError) && typeof userError.message === "string"
                ? [userError.message]
                : [],
            )
          : [],
      );
    });

    if (userErrorMessages.length) {
      const safeMessages = userErrorMessages
        .map((message) => redactSecret(message, accessToken))
        .join("; ");
      throw new Error(`Shopify mutation error: ${safeMessages}`);
    }
  }

  if (result.data == null) {
    throw new Error("Shopify Admin API response did not contain data.");
  }

  return result.data;
}

function getImageMedia(imageUrl?: string, altText?: string) {
  if (imageUrl === undefined) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    throw new Error("imageUrl must be a valid HTTP or HTTPS URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("imageUrl must be a valid HTTP or HTTPS URL.");
  }

  return [{ originalSource: imageUrl, mediaContentType: "IMAGE", alt: altText }];
}

function getProductVisualDescription(
  title: string,
  descriptionHtml?: string,
  vendor?: string,
  productType?: string,
) {
  const description = descriptionHtml
    ?.replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);

  return [title, description, vendor, productType].filter(Boolean).join(", ");
}

export async function uploadImageBufferToShopify(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<string> {
  if (buffer.length === 0 || !filename.trim() || !mimeType.trim()) {
    throw new Error("A non-empty image buffer, filename, and MIME type are required.");
  }

  const data = await shopifyAdminFetch<{
    stagedUploadsCreate: {
      stagedTargets: Array<{
        url: string;
        resourceUrl: string;
        parameters: Array<{ name: string; value: string }>;
      }>;
    };
  }>(
    `mutation StageGeneratedProductImage($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets {
          url
          resourceUrl
          parameters {
            name
            value
          }
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      input: [
        {
          filename,
          mimeType,
          fileSize: buffer.length.toString(),
          httpMethod: "POST",
          resource: "IMAGE",
        },
      ],
    },
  );

  const target = data.stagedUploadsCreate.stagedTargets[0];
  if (!target) {
    throw new Error("Shopify did not return a staged upload target.");
  }
  if (!target.resourceUrl) {
    throw new Error("Shopify did not return a staged resource URL.");
  }

  const formData = new FormData();
  for (const parameter of target.parameters) {
    formData.append(parameter.name, parameter.value);
  }
  formData.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: mimeType }),
    filename,
  );

  const uploadResponse = await fetch(target.url, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!uploadResponse.ok) {
    throw new Error(
      `Shopify image upload failed with HTTP ${uploadResponse.status}.`,
    );
  }

  return target.resourceUrl;
}

async function publishProductToOnlineStore(productId: string): Promise<void> {
  const publicationData = await shopifyAdminFetch<{
    publications: { nodes: Array<{ id: string; name: string }> };
  }>(
    `query FindOnlineStorePublication {
      publications(first: 5) {
        nodes {
          id
          name
        }
      }
    }`,
  );

  const onlineStore = publicationData.publications.nodes.find(
    (publication) => publication.name === "Online Store",
  );

  if (!onlineStore) {
    throw new Error(
      'Could not publish product: the "Online Store" publication was not found.',
    );
  }

  await shopifyAdminFetch<{
    publishablePublish: { userErrors: Array<{ message: string }> };
  }>(
    `mutation PublishProduct($id: ID!, $input: [PublicationInput!]!) {
      publishablePublish(id: $id, input: $input) {
        userErrors {
          field
          message
        }
      }
    }`,
    {
      id: productId,
      input: [{ publicationId: onlineStore.id }],
    },
  );
}

const PRODUCT_CORE_FIELDS = `
  id
  title
  description
  featuredImage {
    url
    altText
  }
  status
  vendor
  productType
  totalInventory
`;

const PRODUCT_VARIANT_FIELDS = `
  id
  title
  price
  sku
  inventoryQuantity
  inventoryItem {
    id
  }
`;

const PRODUCT_FIELDS = `
  ${PRODUCT_CORE_FIELDS}
  variants(first: 10) {
    nodes {
      ${PRODUCT_VARIANT_FIELDS}
    }
  }
`;

const ORDER_FIELDS = `
  id
  name
  createdAt
  displayFinancialStatus
  displayFulfillmentStatus
  totalPriceSet {
    shopMoney {
      amount
      currencyCode
    }
  }
  lineItems(first: 5) {
    edges {
      node {
        title
        quantity
      }
    }
  }
`;

export async function listProducts(query?: string): Promise<ShopifyProduct[]> {
  const data = await shopifyAdminFetch<{
    products: { nodes: ShopifyProduct[] };
  }>(
    `query ListProducts($query: String) {
      products(first: 25, query: $query) {
        nodes {
          ${PRODUCT_FIELDS}
        }
      }
    }`,
    { query: query ?? null },
  );

  return data.products.nodes;
}

export async function listAllProducts(query?: string): Promise<ShopifyProduct[]> {
  type ProductPage = {
    products: {
      nodes: Array<
        Omit<ShopifyProduct, "variants"> & {
          variants: {
            nodes: ProductVariant[];
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
          };
        }
      >;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };

  const allProducts: ShopifyProduct[] = [];
  let after: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const data: ProductPage = await shopifyAdminFetch<ProductPage>(
      `query ListAllProducts($query: String, $after: String) {
        products(first: 25, query: $query, after: $after) {
          nodes {
            ${PRODUCT_CORE_FIELDS}
            variants(first: 10) {
              nodes {
                ${PRODUCT_VARIANT_FIELDS}
              }
              pageInfo {
                hasNextPage
                endCursor
              }
            }
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }`,
      { query: query ?? null, after },
    );

    for (const product of data.products.nodes) {
      const variants = [...product.variants.nodes];
      let variantPageInfo = product.variants.pageInfo;

      while (variantPageInfo.hasNextPage) {
        if (!variantPageInfo.endCursor) {
          throw new Error(
            `Shopify returned another variant page without a cursor for product ${product.id}.`,
          );
        }

        const nextVariantPage = await shopifyAdminFetch<{
          product: {
            variants: {
              nodes: ProductVariant[];
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
            };
          } | null;
        }>(
          `query ListMoreProductVariants($id: ID!, $after: String!) {
            product(id: $id) {
              variants(first: 250, after: $after) {
                nodes {
                  ${PRODUCT_VARIANT_FIELDS}
                }
                pageInfo {
                  hasNextPage
                  endCursor
                }
              }
            }
          }`,
          { id: product.id, after: variantPageInfo.endCursor },
        );

        if (!nextVariantPage.product) {
          throw new Error(
            `Shopify product ${product.id} disappeared while fetching its variants.`,
          );
        }

        variants.push(...nextVariantPage.product.variants.nodes);
        variantPageInfo = nextVariantPage.product.variants.pageInfo;
      }

      allProducts.push({
        ...product,
        variants: { nodes: variants },
      });
    }

    hasNextPage = data.products.pageInfo.hasNextPage;
    after = data.products.pageInfo.endCursor;
    if (hasNextPage && !after) {
      throw new Error("Shopify returned another product page without a cursor.");
    }
  }

  return allProducts;
}

export async function listOrders(limit = 15): Promise<ShopifyOrder[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 250) {
    throw new Error("Order limit must be an integer between 1 and 250.");
  }

  const data = await shopifyAdminFetch<{
    orders: { nodes: ShopifyOrder[] };
  }>(
    `query ListOrders($limit: Int!) {
      orders(first: $limit, sortKey: CREATED_AT, reverse: true) {
        nodes {
          ${ORDER_FIELDS}
        }
      }
    }`,
    { limit },
  );

  return data.orders.nodes;
}

export async function getStoreOverview(): Promise<ShopifyStoreOverview> {
  const lowStockQuery = "inventory_quantity:<=10";
  const data = await shopifyAdminFetch<{
    productsCount: { count: number };
    products: {
      nodes: Array<{ totalInventory: number }>;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
    productVariants: {
      nodes: ShopifyLowStockVariant[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
    orders: { nodes: ShopifyOrder[] };
  }>(
    `query GetStoreOverview($lowStockQuery: String!) {
      productsCount(limit: null) {
        count
      }
      products(first: 250) {
        nodes {
          totalInventory
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
      productVariants(first: 250, query: $lowStockQuery) {
        nodes {
          id
          title
          sku
          inventoryQuantity
          product {
            id
            title
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
      orders(first: 5, sortKey: CREATED_AT, reverse: true) {
        nodes {
          ${ORDER_FIELDS}
        }
      }
    }`,
    { lowStockQuery },
  );

  const lowStockVariants = [...data.productVariants.nodes];
  let pageInfo = data.productVariants.pageInfo;
  let totalUnitsInStock = data.products.nodes.reduce(
    (total, product) => total + product.totalInventory,
    0,
  );
  let productsPageInfo = data.products.pageInfo;

  while (pageInfo.hasNextPage) {
    if (!pageInfo.endCursor) {
      throw new Error(
        "Shopify returned another low-stock page without a cursor.",
      );
    }

    const nextPage = await shopifyAdminFetch<{
      productVariants: {
        nodes: ShopifyLowStockVariant[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    }>(
      `query GetNextLowStockVariants(
        $lowStockQuery: String!
        $after: String!
      ) {
        productVariants(
          first: 250
          after: $after
          query: $lowStockQuery
        ) {
          nodes {
            id
            title
            sku
            inventoryQuantity
            product {
              id
              title
            }
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }`,
      { lowStockQuery, after: pageInfo.endCursor },
    );

    lowStockVariants.push(...nextPage.productVariants.nodes);
    pageInfo = nextPage.productVariants.pageInfo;
  }

  while (productsPageInfo.hasNextPage) {
    if (!productsPageInfo.endCursor) {
      throw new Error(
        "Shopify returned another product page without a cursor.",
      );
    }

    const nextPage = await shopifyAdminFetch<{
      products: {
        nodes: Array<{ totalInventory: number }>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    }>(
      `query GetNextProductInventory($after: String!) {
        products(first: 250, after: $after) {
          nodes {
            totalInventory
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }`,
      { after: productsPageInfo.endCursor },
    );

    totalUnitsInStock += nextPage.products.nodes.reduce(
      (total, product) => total + product.totalInventory,
      0,
    );
    productsPageInfo = nextPage.products.pageInfo;
  }

  return {
    productCount: data.productsCount.count,
    totalUnitsInStock,
    lowStockVariants,
    recentOrders: data.orders.nodes,
  };
}

export async function createProduct({
  title,
  descriptionHtml,
  vendor,
  productType,
  price,
  imageUrl,
  visualPrompt,
  generateImage,
  publishToOnlineStore,
  status,
}: {
  title: string;
  descriptionHtml?: string;
  vendor?: string;
  productType?: string;
  price: string | number;
  imageUrl?: string;
  visualPrompt?: string;
  generateImage?: boolean;
  publishToOnlineStore?: boolean;
  status?: ShopifyProductStatus;
}): Promise<ShopifyProductMutationResult> {
  if (publishToOnlineStore && status !== undefined && status !== "ACTIVE") {
    throw new Error(
      "A product must have ACTIVE status to be published to the Online Store.",
    );
  }

  const data = await shopifyAdminFetch<{
    productCreate: { product: ShopifyProduct | null };
  }>(
    `mutation CreateProduct($product: ProductCreateInput!) {
      productCreate(product: $product) {
        product {
          ${PRODUCT_FIELDS}
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      product: {
        title,
        descriptionHtml,
        vendor,
        productType,
        status: status ?? (publishToOnlineStore ? "ACTIVE" : "DRAFT"),
      },
    },
  );

  const product = data.productCreate.product;
  if (!product) {
    throw new Error("Shopify productCreate did not return the created product.");
  }

  const defaultVariant = product.variants.nodes[0];
  if (!defaultVariant) {
    throw new Error("Shopify productCreate did not return a default variant.");
  }

  const priceData = await shopifyAdminFetch<{
    productVariantsBulkUpdate: { product: ShopifyProduct | null };
  }>(
    `mutation SetProductPrice(
      $productId: ID!
      $variants: [ProductVariantsBulkInput!]!
    ) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        product {
          ${PRODUCT_FIELDS}
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      productId: product.id,
      variants: [{ id: defaultVariant.id, price: String(price) }],
    },
  );

  const pricedProduct = priceData.productVariantsBulkUpdate.product;
  if (!pricedProduct) {
    throw new Error(
      "Shopify productVariantsBulkUpdate did not return the created product.",
    );
  }

  if (publishToOnlineStore) {
    await publishProductToOnlineStore(pricedProduct.id);
  }

  if (imageUrl !== undefined || generateImage !== false) {
    try {
      const imageResult =
        imageUrl !== undefined
          ? await addProductImage({
              id: pricedProduct.id,
              imageUrl,
              altText: title,
            })
          : await generateAndUploadProductImage(
              pricedProduct.id,
              title,
              visualPrompt ??
                getProductVisualDescription(
                  title,
                  descriptionHtml,
                  vendor,
                  productType,
                ),
            );
      return {
        ...pricedProduct,
        imageUpload: {
          status: imageResult.imageStatus,
          imageUrl: imageResult.imageUrl,
        },
      };
    } catch (error) {
      console.error("Product image generation or upload failed:", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
      return {
        ...pricedProduct,
        imageUpload: {
          status: "FAILED",
          imageUrl: null,
          error:
            error instanceof Error
              ? error.message
              : "The product image could not be generated or uploaded.",
        },
      };
    }
  }

  return pricedProduct;
}

export async function updateProduct({
  id,
  title,
  descriptionHtml,
  vendor,
  productType,
  status,
  price,
  variantId,
  imageUrl,
  visualPrompt,
  generateImage,
  publishToOnlineStore,
}: {
  id: string;
  title?: string;
  descriptionHtml?: string;
  vendor?: string;
  productType?: string;
  status?: ShopifyProductStatus;
  price?: string | number;
  variantId?: string;
  imageUrl?: string;
  visualPrompt?: string;
  generateImage?: boolean;
  publishToOnlineStore?: boolean;
}): Promise<ShopifyProductMutationResult> {
  if ((price === undefined) !== (variantId === undefined)) {
    throw new Error("Provide both price and variantId to update a variant price.");
  }

  if (publishToOnlineStore && status !== undefined && status !== "ACTIVE") {
    throw new Error(
      "A product must have ACTIVE status to be published to the Online Store.",
    );
  }

  const productInput: ShopifyProductInput & { id: string } = { id };
  if (title !== undefined) productInput.title = title;
  if (descriptionHtml !== undefined) {
    productInput.descriptionHtml = descriptionHtml;
  }
  if (vendor !== undefined) productInput.vendor = vendor;
  if (productType !== undefined) productInput.productType = productType;
  if (status !== undefined) productInput.status = status;
  if (publishToOnlineStore) productInput.status = "ACTIVE";

  const hasProductFields = Object.keys(productInput).length > 1;
  if (
    !hasProductFields &&
    price === undefined &&
    imageUrl === undefined &&
    !generateImage &&
    visualPrompt === undefined &&
    !publishToOnlineStore
  ) {
    throw new Error(
      "Provide at least one product field, a variant price, an image, or publication.",
    );
  }

  let product: ShopifyProductMutationResult | null = null;

  if (hasProductFields) {
    const data = await shopifyAdminFetch<{
      productUpdate: { product: ShopifyProduct | null };
    }>(
      `mutation UpdateProduct($product: ProductUpdateInput!) {
        productUpdate(product: $product) {
          product {
            ${PRODUCT_FIELDS}
          }
          userErrors {
            field
            message
          }
        }
      }`,
      { product: productInput },
    );

    product = data.productUpdate.product;
    if (!product) {
      throw new Error("Shopify productUpdate did not return the updated product.");
    }
  }

  if (price !== undefined && variantId !== undefined) {
    const data = await shopifyAdminFetch<{
      productVariantsBulkUpdate: { product: ShopifyProduct | null };
    }>(
      `mutation UpdateProductPrice(
        $productId: ID!
        $variants: [ProductVariantsBulkInput!]!
      ) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          product {
            ${PRODUCT_FIELDS}
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        productId: id,
        variants: [{ id: variantId, price: String(price) }],
      },
    );

    product = data.productVariantsBulkUpdate.product ?? product;
  }

  if (publishToOnlineStore) {
    await publishProductToOnlineStore(id);
  }

  if (
    imageUrl !== undefined ||
    generateImage === true ||
    visualPrompt !== undefined
  ) {
    if (!product) {
      product = await getProductImageContext(id);
      if (!product) {
        throw new Error("Shopify could not find the product to update.");
      }
    }

    try {
      const imageResult =
        imageUrl !== undefined
          ? await addProductImage({
              id,
              imageUrl,
              altText: product.title,
            })
          : await generateAndUploadProductImage(
              id,
              title ?? product.title,
              visualPrompt ??
                getProductVisualDescription(
                  title ?? product.title,
                  descriptionHtml ?? product.description,
                  vendor ?? product.vendor,
                  productType ?? product.productType,
                ),
            );
      product = {
        ...product,
        imageUpload: {
          status: imageResult.imageStatus,
          imageUrl: imageResult.imageUrl,
        },
      };
    } catch (error) {
      console.error("Product image generation or upload failed:", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
      product = {
        ...product,
        imageUpload: {
          status: "FAILED",
          imageUrl: null,
          error:
            error instanceof Error
              ? error.message
              : "The product image could not be generated or uploaded.",
        },
      };
    }
  }

  if (!product) {
    throw new Error("Shopify Admin API did not return the updated product.");
  }

  return product;
}

export async function addProductImage({
  id,
  imageUrl,
  altText,
}: {
  id: string;
  imageUrl: string;
  altText?: string;
}): Promise<{
  productId: string;
  productTitle: string;
  imageStatus: string;
  imageUrl: string | null;
}> {
  const media = getImageMedia(imageUrl, altText);
  if (!media) {
    throw new Error("A product image URL is required.");
  }

  const data = await shopifyAdminFetch<{
    productCreateMedia: {
      product: Pick<ShopifyProduct, "id" | "title"> | null;
      media: Array<{
        status: string;
        mediaContentType: string;
        image?: { url: string } | null;
      }>;
    };
  }>(
    `mutation AddProductImage(
      $productId: ID!
      $media: [CreateMediaInput!]!
    ) {
      productCreateMedia(productId: $productId, media: $media) {
        product {
          id
          title
        }
        media {
          status
          mediaContentType
          ... on MediaImage {
            image {
              url
            }
          }
        }
        mediaUserErrors {
          field
          message
        }
        userErrors {
          field
          message
        }
      }
    }`,
    { productId: id, media },
  );

  const { product, media: createdMedia } = data.productCreateMedia;
  const image = createdMedia[0];
  if (!product || !image) {
    throw new Error("Shopify did not confirm the product image upload.");
  }
  if (image.status === "FAILED") {
    throw new Error("Shopify failed to process the product image.");
  }

  return {
    productId: product.id,
    productTitle: product.title,
    imageStatus: image.status,
    imageUrl: image.image?.url ?? null,
  };
}

export async function generateAndUploadProductImage(
  productId: string,
  productTitle: string,
  visualPrompt?: string,
): Promise<{
  productId: string;
  productTitle: string;
  imageStatus: string;
  imageUrl: string | null;
}> {
  const apiKey = process.env.POLLINATIONS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Missing required environment variable: POLLINATIONS_API_KEY");
  }

  const prompt = `professional studio product photography of ${visualPrompt || productTitle}, clean minimal background, sharp focus, commercial lighting`;
  const imageUrl = new URL(
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}`,
  );
  imageUrl.searchParams.set("width", "800");
  imageUrl.searchParams.set("height", "800");
  imageUrl.searchParams.set("nologo", "true");
  imageUrl.searchParams.set("enhance", "true");

  const response = await fetch(imageUrl, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "image/jpeg",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    throw new Error(
      `Pollinations image generation failed with HTTP ${response.status}.`,
    );
  }

  const contentType = response.headers.get("content-type")?.split(";")[0];
  if (contentType !== "image/jpeg") {
    throw new Error(
      `Pollinations returned ${contentType ?? "an unknown content type"} instead of a JPEG image.`,
    );
  }

  const imageBytes = await response.arrayBuffer();
  if (imageBytes.byteLength === 0 || imageBytes.byteLength > 20 * 1024 * 1024) {
    throw new Error("Pollinations returned an empty or oversized image.");
  }

  const resourceUrl = await uploadImageBufferToShopify(
    Buffer.from(imageBytes),
    `${Date.now()}-product.jpg`,
    "image/jpeg",
  );

  return addProductImage({
    id: productId,
    imageUrl: resourceUrl,
    altText: productTitle,
  });
}

export async function getProductImageContext(id: string): Promise<{
  id: string;
  title: string;
  description: string;
  featuredImage: ShopifyProduct["featuredImage"];
  status: ShopifyProductStatus;
  vendor: string;
  productType: string;
  totalInventory: number;
  variants: ShopifyProduct["variants"];
} | null> {
  const data = await shopifyAdminFetch<{
    product: ShopifyProduct | null;
  }>(
    `query ProductImageContext($id: ID!) {
      product(id: $id) {
        ${PRODUCT_FIELDS}
      }
    }`,
    { id },
  );

  return data.product;
}

export async function updateInventory({
  inventoryItemId,
  quantity,
}: {
  inventoryItemId: string;
  quantity: number;
}): Promise<{
  quantityChange: number;
  inventoryAdjustmentGroup: {
    createdAt: string;
    reason: string;
  } | null;
}> {
  const locationData = await shopifyAdminFetch<{
    locations: { nodes: Array<{ id: string }> };
  }>(
    `query GetPrimaryLocation {
      locations(first: 1) {
        nodes {
          id
        }
      }
    }`,
  );

  const location = locationData.locations.nodes[0];
  if (!location) {
    throw new Error("Shopify store has no location for inventory updates.");
  }

  const inventoryData = await shopifyAdminFetch<{
    inventoryItem: {
      inventoryLevel: {
        quantities: Array<{ name: string; quantity: number }>;
      } | null;
    } | null;
  }>(
    `query GetCurrentInventoryQuantity($inventoryItemId: ID!, $locationId: ID!) {
      inventoryItem(id: $inventoryItemId) {
        inventoryLevel(locationId: $locationId) {
          quantities(names: ["available"]) {
            name
            quantity
          }
        }
      }
    }`,
    { inventoryItemId, locationId: location.id },
  );

  const inventoryItem = inventoryData.inventoryItem;
  if (!inventoryItem) {
    throw new Error("Shopify inventory item was not found.");
  }

  const inventoryLevel = inventoryItem.inventoryLevel;
  if (!inventoryLevel) {
    throw new Error(
      "Inventory item is not active at the primary Shopify location.",
    );
  }

  const changeFromQuantity = inventoryLevel.quantities.find(
    ({ name }) => name === "available",
  )?.quantity;
  if (changeFromQuantity === undefined) {
    throw new Error(
      "Could not read the current available inventory quantity at the primary Shopify location.",
    );
  }

  const data = await shopifyAdminFetch<{
    inventorySetQuantities: {
      inventoryAdjustmentGroup: {
        createdAt: string;
        reason: string;
      } | null;
    };
  }>(
    `mutation SetInventoryQuantity(
      $input: InventorySetQuantitiesInput!
      $idempotencyKey: String!
    ) {
      inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
        inventoryAdjustmentGroup {
          createdAt
          reason
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      input: {
        name: "available",
        reason: "correction",
        quantities: [
          {
            inventoryItemId,
            locationId: location.id,
            quantity,
            changeFromQuantity,
          },
        ],
      },
      idempotencyKey: randomUUID(),
    },
  );

  return {
    ...data.inventorySetQuantities,
    quantityChange: quantity - changeFromQuantity,
  };
}

export async function deleteProduct(id: string): Promise<string> {
  const data = await shopifyAdminFetch<{
    productDelete: { deletedProductId: string | null };
  }>(
    `mutation DeleteProduct($input: ProductDeleteInput!) {
      productDelete(input: $input) {
        deletedProductId
        userErrors {
          field
          message
        }
      }
    }`,
    { input: { id } },
  );

  const deletedProductId = data.productDelete.deletedProductId;
  if (!deletedProductId) {
    throw new Error("Shopify productDelete did not return a deleted product ID.");
  }

  return deletedProductId;
}
