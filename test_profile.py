import instaloader

L = instaloader.Instaloader(
    download_pictures=False,
    download_videos=False,
    save_metadata=False
)

try:
    profile = instaloader.Profile.from_username(
        L.context, "instagram"
    )

    print("Username:", profile.username)

    for index, post in enumerate(profile.get_posts(), start=1):
        print("Post:", index)
        print("Image URL:", post.url)
        print("Is Video:", post.is_video)
        print("-" * 30)

        if index >= 3:
            break

except Exception as error:
    print("Error:", error)