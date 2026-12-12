import 'routes.dart';

class RootPage extends StatelessWidget {
  const RootPage({super.key});
  @override
  Widget build(BuildContext context) => Column(children: [
    // A literal path that is the enum's derived path.
    TextButton(onPressed: () => context.go('/login/details'), child: const Text('Details')),
    TextButton(onPressed: () => context.goNamed(Screen.profile.routeName), child: const Text('Profile')),
    TextButton(onPressed: () => context.push(Tab.search.path), child: const Text('Search')),
    TextButton(onPressed: () => context.push('/tabs/feed'), child: const Text('Feed')),
    TextButton(onPressed: () => context.go('/user/profile'), child: const Text('Profile by path')),
    // Two enum values joined into one location.
    TextButton(onPressed: () => context.go('${AppRoute.login.toPath}/${AppRoute.details.toSubPath}'), child: const Text('Joined')),
    TextButton(onPressed: () => show(Mood.happy.label), child: const Text('Mood')),
  ]);
}

class LoginPage extends StatelessWidget {
  const LoginPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class DetailsPage extends StatelessWidget {
  const DetailsPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class ProfilePage extends StatelessWidget {
  const ProfilePage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class FeedPage extends StatelessWidget {
  const FeedPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class SearchPage extends StatelessWidget {
  const SearchPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
