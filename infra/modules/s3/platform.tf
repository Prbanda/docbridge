# G3: the document platform's own store, where delivered documents live permanently (no lifecycle expiry).
# Same protections as staging: SSE-KMS with Bucket Keys, all public access blocked, TLS-only.

resource "aws_s3_bucket" "platform" {
  bucket        = "${local.name}-platform-docs-${data.aws_caller_identity.current.account_id}"
  force_destroy = var.force_destroy
}

resource "aws_s3_bucket_server_side_encryption_configuration" "platform" {
  bucket = aws_s3_bucket.platform.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
    bucket_key_enabled = true
  }
}

# The final store for clinical documents: a DeleteObject (ingest drops its copy when a concurrent duplicate wins, or
# any future bug) only adds a delete marker, so a delivered document can be restored by removing the marker.
resource "aws_s3_bucket_versioning" "platform" {
  bucket = aws_s3_bucket.platform.id

  versioning_configuration {
    status = "Enabled"
  }
}

# Current versions never expire. Overwritten or deleted versions are kept for the recovery window, then removed, so
# duplicate-ingest copies don't accumulate.
resource "aws_s3_bucket_lifecycle_configuration" "platform" {
  bucket = aws_s3_bucket.platform.id

  rule {
    id     = "noncurrent-versions-and-markers"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.platform_noncurrent_version_days
    }

    expiration {
      expired_object_delete_marker = true
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.platform]
}

resource "aws_s3_bucket_public_access_block" "platform" {
  bucket                  = aws_s3_bucket.platform.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "platform_tls_only" {
  bucket = aws_s3_bucket.platform.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.platform.arn, "${aws_s3_bucket.platform.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.platform]
}

output "platform_bucket_name" {
  value = aws_s3_bucket.platform.bucket
}

output "platform_bucket_arn" {
  value = aws_s3_bucket.platform.arn
}
