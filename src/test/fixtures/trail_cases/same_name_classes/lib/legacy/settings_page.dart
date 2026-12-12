// Not the page of the /settings route.
class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/old'), child: const Text('Old'));
}
